import {createInventoryIngestHandler} from '../_shared/mgj-inventory-relay.mjs';

const env = (name: string) => Deno.env.get(name) || '';
Deno.serve(createInventoryIngestHandler({
  enabled: env('MGJ_INVENTORY_INGEST_ENABLED') === '1',
  supabaseUrl: env('SUPABASE_URL'),
  serviceKey: env('SUPABASE_SERVICE_ROLE_KEY'),
  publicKey: env('MGJ_INVENTORY_SOURCE_PUBLIC_KEY'),
  keyId: env('MGJ_INVENTORY_SOURCE_KEY_ID'),
}));
