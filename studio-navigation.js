// User Timing stays in this tab. No analytics endpoint, identifiers or payloads.
(() => {
  if (!window.performance?.measure || !performance.clearMeasures) return;
  const starts = new Map([['identity', 0]]);
  const timing = {
    start(key) { starts.set(key, performance.now()); },
    finish(key) {
      if (!starts.has(key)) return;
      const start = starts.get(key);
      starts.delete(key);
      const label = 'studio.' + key;
      try {
        performance.clearMeasures(label);
        performance.measure(label, { start, end:performance.now() });
      } catch (_) { /* User Timing Level 3 is optional. */ }
    }
  };
  window.studioTiming = timing;
  window.addEventListener('staff-identity-changed', () => timing.finish('identity'), {once:true});
})();

// A view-only index. Keep the original form mounted, including unsaved inputs and photos.
(() => {
  if (!window.customElements || customElements.get('studio-hair-nav')) return;
  const sections = [
    ['client', '客户'], ['diagnosis', '诊断'], ['design', '设计'], ['plan', '方案'],
    ['parameters', '参数'], ['care', '护理'], ['photos', '照片'], ['result', '评定']
  ];

  class HairIndex extends HTMLElement {
    connectedCallback() {
      const modal = this.closest('#hair-analysis-modal');
      if (!modal) return;
      const back = modal.querySelector('.hair-jump-back');
      const viewSwitch = this.previousElementSibling;
      const parts = sections.map(([key, title]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = title;
        button.addEventListener('click', () => jump(key));
        return { key, button };
      });
      this.setAttribute('role', 'navigation');
      this.setAttribute('aria-label', '表单快速定位');
      this.replaceChildren(...parts.map(item => item.button));
      const flow = this.parentElement.querySelector('#hair-form-flow');
      if (!flow) return;
      for (const part of parts) {
        part.target = flow.querySelector('[data-part="' + part.key + '"]');
        part.button.hidden = !part.target;
      }
      let previous = null, frame = 0, requested = null;
      const visible = () => this.isConnected && !this.closest('.hair-record-readonly-mode') &&
        flow.getClientRects().length > 0 && !modal.inert;
      const offset = () => modal.getBoundingClientRect().top +
        parseFloat(getComputedStyle(modal).paddingTop) + parseFloat(getComputedStyle(this).top) +
        this.offsetHeight + 12;
      const update = () => {
        frame = 0;
        if (!visible()) {
          if (back) back.hidden = true;
          return;
        }
        const line = offset() + 12;
        let active = parts[0];
        for (const part of parts) {
          if (part.target && part.target.getClientRects().length &&
              part.target.getBoundingClientRect().top <= line) active = part;
        }
        // The last headings can share the same scroll limit on a tall screen.
        if (requested && Math.abs(modal.scrollTop - requested.top) < 2) active = requested.part;
        else {
          requested = null;
          if (modal.scrollHeight - modal.clientHeight - modal.scrollTop < 2) active = parts[parts.length-1];
        }
        if (active.button !== this.querySelector('[aria-current]')) {
          for (const part of parts) part.button.removeAttribute('aria-current');
          active.button.setAttribute('aria-current', 'location');
        }
        if (back) back.hidden = previous === null;
      };
      const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
      const move = (top, part) => {
        modal.scrollTop = Math.max(0, top);
        requested = part ? {part, top:modal.scrollTop} : null;
        schedule();
      };
      const jump = key => {
        if (!visible()) return;
        const part = parts.find(p => p.key === key);
        const target = part.target;
        if (!target || !target.getClientRects().length) return;
        const top = key === 'client' ? 0 : modal.scrollTop + target.getBoundingClientRect().top - offset();
        const start = modal.scrollTop;
        move(top, part);
        if (Math.abs(start - modal.scrollTop) >= 2) previous = start;
      };
      const restore = () => {
        if (!visible() || previous === null) return;
        move(previous);
        previous = null;
      };
      const reset = () => { previous = requested = null; schedule(); };
      modal.addEventListener('scroll', schedule, { passive: true });
      window.addEventListener('resize', schedule);
      viewSwitch?.addEventListener('click', reset);
      back?.addEventListener('click', restore);
      this.cleanup = () => {
        cancelAnimationFrame(frame);
        modal.removeEventListener('scroll', schedule);
        window.removeEventListener('resize', schedule);
        viewSwitch?.removeEventListener('click', reset);
        back?.removeEventListener('click', restore);
        if (back) back.hidden = true;
      };
      schedule();
    }
    disconnectedCallback() { this.cleanup?.(); }
  }
  customElements.define('studio-hair-nav', HairIndex);
})();
