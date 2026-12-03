"""Read-only source projection. No network, credentials or business writes here."""
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
import re
import time
import uuid

MAX_ROWS = 5000
PAGE_SIZE = 50
MAX_SECONDS = 45
COMPANY_ID = '02463a53-dfdb-4291-b04d-dd1d85f9d998'
STORE_MAPPINGS = {
    'ziyou': {'storeId': 'ea7e281f-a254-4664-bb03-cf1acf48d79d', 'companyId': COMPANY_ID,
              'mgjShopId': '1009951', 'name': '自由手艺人', 'parentShopId': '1103470'},
    'xiangli': {'storeId': '8d057980-ff8f-4b2c-9c7f-4dd23a568f35', 'companyId': COMPANY_ID,
                'mgjShopId': '1837032', 'name': '向里造型', 'parentShopId': '1103470'},
}
ACTIONS = {
    'metadata': 'metedata!reservationMetadata.action',
    'list': 'stockApi!getAllDepotList.action',
    'page': 'stockApi!getDepotList.action',
}

class InventoryFailure(ValueError):
    pass

class InventoryDeferred(InventoryFailure):
    pass

def unavailable_batch(scope, status, reason, started, observed):
    """A new failed/deferred acquisition, never a renewed old success."""
    if status not in ('failed', 'deferred') or not re.fullmatch(r'[a-z_]{1,64}', reason):
        raise InventoryFailure('invalid_failure_state')
    return {'schemaVersion': 2, 'source': 'meiguanjia', 'status': status, 'reason': reason,
        'storeId': scope['storeId'], 'companyId': scope['companyId'], 'mgjShopId': scope['mgjShopId'],
        'readBatchId': str(uuid.uuid4()), 'readStartedAt': started, 'observedAt': observed,
        'rows': [], 'sourceUpdatedAt': None, 'atomicSnapshot': False}

def decimal_text(value, signed=True):
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, Decimal, str)):
        raise InventoryFailure('invalid_source_quantity')
    if isinstance(value, str) and not re.fullmatch(r'-?\d+(?:\.\d+)?', value):
        raise InventoryFailure('invalid_source_quantity')
    try:
        number = Decimal(value)
    except InvalidOperation:
        raise InventoryFailure('invalid_source_quantity') from None
    if not number.is_finite() or (not signed and number < 0):
        raise InventoryFailure('invalid_source_quantity')
    result = format(number, 'f')
    if len(result) > 64:
        raise InventoryFailure('invalid_source_quantity')
    return result

def rows_by_id(rows, scope):
    if not isinstance(rows, list) or len(rows) > MAX_ROWS:
        raise InventoryFailure('invalid_source_rows')
    result = {}
    for row in rows:
        if not isinstance(row, dict):
            raise InventoryFailure('invalid_source_row')
        product_id = row.get('id')
        if not isinstance(product_id, str) or not re.fullmatch(r'[1-9]\d{0,29}', product_id) or product_id in result:
            raise InventoryFailure('duplicate_or_missing_product_id')
        if str(row.get('shopid')) != scope['mgjShopId']:
            raise InventoryFailure('cross_store_source_row')
        name, unit = row.get('name'), row.get('unit')
        if not isinstance(name, str) or not name.strip() or len(name) > 200:
            raise InventoryFailure('invalid_product_name')
        if unit is not None and not isinstance(unit, str):
            raise InventoryFailure('invalid_source_unit')
        if isinstance(unit, str) and not unit.strip():
            unit = None  # Unknown original unit, never infer one from names/capacity.
        if unit is not None and len(unit) > 200:
            raise InventoryFailure('invalid_source_unit')
        result[product_id] = {'storeId': scope['storeId'], 'mgjShopId': scope['mgjShopId'],
            'mgjProductId': product_id, 'name': name, 'unit': unit,
            'quantity': decimal_text(row.get('num')), 'safetyStock': decimal_text(row.get('safenumber'), False)}
    return result

def same_quantities(left, right):
    if left.keys() != right.keys():
        return False
    for product_id in left:
        a, b = left[product_id], right[product_id]
        if a['name'] != b['name'] or a['unit'] != b['unit']:
            return False
        qa, qb = a['quantity'], b['quantity']
        if qa is None or qb is None:
            if qa is not None or qb is not None:
                return False
        elif Decimal(qa) != Decimal(qb):
            return False
    return True

def collect_inventory(fetch, scope, now=None, monotonic=time.monotonic):
    """One complete store read. `fetch` must coordinate each request independently."""
    now = now or (lambda: datetime.now(timezone.utc))
    started = now().isoformat()
    deadline = monotonic() + MAX_SECONDS
    def request(kind, payload=None):
        if monotonic() >= deadline:
            raise InventoryDeferred('inventory_budget')
        result = fetch(kind, payload, scope, deadline)
        if not isinstance(result, dict) or type(result.get('code')) is not int or result['code'] != 0:
            raise InventoryFailure('source_not_accepted')
        return result
    metadata = request('metadata').get('content')
    shops = metadata.get('shops') if isinstance(metadata, dict) else None
    matched = [s for s in shops if isinstance(s, dict) and str(s.get('id')) == scope['mgjShopId']] if isinstance(shops, list) else []
    if len(matched) != 1 or matched[0].get('osName') != scope['name'] or str(matched[0].get('parentId')) != scope['parentShopId']:
        raise InventoryFailure('store_mapping_unverified')
    basic = {'shopId': scope['mgjShopId'], 'parentShopId': scope['parentShopId']}
    before = rows_by_id(request('list', basic).get('content'), scope)
    pages, declared, page_number = [], None, 0
    while True:
        payload = {'shopId': scope['mgjShopId'], 'pageNumber': page_number, 'pageSize': PAGE_SIZE,
            'keyWord': None, 'depot': {'supplierid': '', 'type': -1, 'marqueid': None, 'subMarqueId': None, 'brandNo': None}, 'excludezero': 0}
        result = request('page', payload)
        total, incoming = result.get('count'), result.get('content')
        if type(total) is not int or total < 0 or total > MAX_ROWS or (declared is not None and declared != total):
            raise InventoryFailure('source_total_changed_or_invalid')
        declared = total
        expected = min(PAGE_SIZE, max(0, total-page_number*PAGE_SIZE))
        if not isinstance(incoming, list) or len(incoming) != expected:
            raise InventoryFailure('source_page_incomplete')
        pages.extend(incoming)
        if len(pages) == total:
            break
        page_number += 1
        if page_number >= MAX_ROWS // PAGE_SIZE:
            raise InventoryFailure('source_page_limit')
    full = rows_by_id(pages, scope)
    after = rows_by_id(request('list', basic).get('content'), scope)
    if len(full) != declared or not same_quantities(before, full) or not same_quantities(full, after):
        raise InventoryFailure('source_changed_during_read')
    # This is our acquisition interval, not an invented source update timestamp.
    return {'schemaVersion': 2, 'source': 'meiguanjia', 'status': 'success',
        'storeId': scope['storeId'], 'companyId': scope['companyId'], 'mgjShopId': scope['mgjShopId'],
        'readBatchId': str(uuid.uuid4()), 'readStartedAt': started, 'observedAt': now().isoformat(),
        'sourceUpdatedAt': None, 'atomicSnapshot': False, 'consistency': 'before_after_match',
        'consistencyFields': ['id', 'name', 'num', 'unit'], 'declaredTotal': declared,
        'beforeCount': len(before), 'afterCount': len(after), 'rows': list(full.values())}
