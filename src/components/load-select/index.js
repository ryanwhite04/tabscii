// A native select with an asynchronously loaded, labelled option list.
class LoadSelect extends HTMLElement {
  static get observedAttributes() {
    return ['src', 'value', 'disabled', 'label'];
  }

  connectedCallback() {
    if (!this.select) {
      const label = document.createElement('label');
      this.caption = document.createElement('span');
      this.select = document.createElement('select');
      this.error = document.createElement('small');
      this.error.className = 'load-error';
      this.error.hidden = true;
      this.error.setAttribute('role', 'status');
      label.append(this.caption, this.select);
      this.replaceChildren(label, this.error);
      this.select.addEventListener('change', event => {
        // The public event includes the selected value, as the old component did.
        event.stopPropagation();
        this.value = this.select.value;
        this.dispatchEvent(new CustomEvent('change', {
          detail: this.value,
          bubbles: true,
          composed: true,
        }));
      });
    }
    this.load();
  }

  disconnectedCallback() {
    this.request?.abort();
  }

  attributeChangedCallback(name) {
    if (!this.select) return;
    if (name === 'src' && this.isConnected) this.load();
    if (name === 'value') this.select.value = this.getAttribute('value') || '';
    if (name === 'disabled') this.select.disabled = this.hasAttribute('disabled') || this.loading;
    if (name === 'label') this.caption.textContent = this.getAttribute('label') || this.json?.label || 'Choose an option';
  }

  get value() {
    return this.select ? this.select.value : this.getAttribute('value') || '';
  }

  set value(value) {
    this.setAttribute('value', String(value ?? ''));
    if (this.select) this.select.value = String(value ?? '');
  }

  get disabled() {
    return this.hasAttribute('disabled');
  }

  set disabled(value) {
    this.toggleAttribute('disabled', Boolean(value));
  }

  async load() {
    this.request?.abort();
    const request = new AbortController();
    this.request = request;
    this.loading = true;
    this.select.disabled = true;
    this.error.hidden = true;
    this.caption.textContent = this.getAttribute('label') || 'Choose an option';
    this.select.replaceChildren(new Option('Loading…', ''));
    try {
      const src = this.getAttribute('src');
      if (!src) throw new Error('No option list has been configured.');
      const response = await fetch(src, { signal: request.signal });
      if (!response.ok) throw new Error(`The option list could not be loaded (${response.status}).`);
      const json = await response.json();
      if (request !== this.request) return;
      if (!json || (!Array.isArray(json.options) && !Array.isArray(json.optgroups))) {
        throw new Error('The option list has an unsupported format.');
      }
      this.json = json;
      this.caption.textContent = this.getAttribute('label') || json.label || 'Choose an option';
      const options = document.createDocumentFragment();
      const placeholder = this.getAttribute('placeholder');
      if (placeholder) options.append(new Option(placeholder, ''));
      const addOptions = (parent, entries) => {
        for (const entry of entries || []) {
          if (typeof entry === 'string') parent.append(new Option(entry, entry));
          else if (entry && typeof entry.value === 'string') {
            parent.append(new Option(entry.label || entry.value, entry.value));
          }
        }
      };
      addOptions(options, json.options);
      for (const group of json.optgroups || []) {
        const optgroup = document.createElement('optgroup');
        optgroup.label = group.label || '';
        addOptions(optgroup, group.options);
        if (optgroup.children.length) options.append(optgroup);
      }
      this.select.replaceChildren(options);
      if (this.hasAttribute('value')) this.select.value = this.getAttribute('value');
      this.dispatchEvent(new CustomEvent('load', { bubbles: true }));
    } catch (error) {
      if (error.name === 'AbortError' || request !== this.request) return;
      this.select.replaceChildren(new Option('Unavailable', ''));
      this.error.textContent = error.message;
      this.error.hidden = false;
      this.dispatchEvent(new CustomEvent('loaderror', {
        detail: { message: error.message, src: this.getAttribute('src') },
        bubbles: true,
      }));
    } finally {
      if (request === this.request) {
        this.loading = false;
        this.select.disabled = this.hasAttribute('disabled') || !this.error.hidden;
      }
    }
  }
}

customElements.define('load-select', LoadSelect);
