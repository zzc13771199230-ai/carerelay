import { renderConsentCard } from './index.js';

if (!customElements.get('sly-egress-guard')) {
  customElements.define('sly-egress-guard', class extends HTMLElement {
    ask(info) {
      return renderConsentCard(this, info);
    }

    disconnectedCallback() {
      for (const dialog of this.querySelectorAll('dialog[open]')) dialog.close();
    }
  });
}
