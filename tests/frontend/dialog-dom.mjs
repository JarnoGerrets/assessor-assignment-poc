// Only the DOM operations used by these tests. Real keyboard/default actions run in Chromium.
export class Element extends EventTarget {
  constructor(tag) { super(); this.tag = tag; }
  children = [];
  dataset = {};
  className = '';
  classList = {
    add: name => { this.className += ' ' + name; },
    toggle: (name, value) => { if (value) this.classList.add(name); },
  };
  disabled = false;
  value = '';
  setAttribute(name, value) { this[name] = value; }
  append(...nodes) {
    for (const node of nodes) if (node instanceof Element) {
      node.parentElement = this;
      this.children.push(node);
    }
  }
  prepend(node) { if (node instanceof Element) { this.children.unshift(node); node.parentElement = this; } }
  child(tag) { const element = new Element(tag); this.append(element); return element; }
  createTHead() { return this.child('thead'); }
  createTBody() { return this.child('tbody'); }
  insertRow() { return this.child('tr'); }
  insertCell() { return this.child('td'); }
  replaceChildren(...nodes) { this.children = []; this.value = ''; this.append(...nodes); }
  replaceWith(node) {
    const siblings = this.parentElement.children;
    siblings[siblings.indexOf(this)] = node;
    node.parentElement = this.parentElement;
  }
  add(option) { this.append(option); }
  querySelector(selector) {
    return this.children.find(el => el.tag === selector || el.className.split(' ').includes(selector.slice(1)) && selector.startsWith('.'))
      ?? this.children.map(el => el.querySelector(selector)).find(Boolean);
  }
  focus() { document.activeElement = this; }
  showModal() { this.isConnected = this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  remove() { this.isConnected = false; }
  reportValidity() { return true; }
  checkValidity() { return true; }
}

export function setupDocument() {
  globalThis.document = Object.assign(new EventTarget(), {
    body: new Element('body'), createElement: tag => new Element(tag), querySelector: () => null,
    querySelectorAll: () => [], getElementById: () => null,
  });
  globalThis.Option = class extends Element {
    constructor(text, value) { super('option'); this.value = value; this.text = text; }
  };
}
