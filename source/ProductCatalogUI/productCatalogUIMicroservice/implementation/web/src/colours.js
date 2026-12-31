// The colour that marks a type of resource everywhere. They follow the fibre colour code (TIA-598): blue,
// orange, green, brown, slate, violet, rose, aqua. A style sheet object works with the content security policy.
import { RESOURCES } from './resources.js';

const COLOURS = ['#1f6fc9', '#e0701c', '#1f8a4c', '#86572f', '#64748b', '#7446b8', '#cf4f86', '#12909a', '#16263d'];

const sheet = new CSSStyleSheet();
sheet.replaceSync(Object.keys(RESOURCES).map((type, i) => `[data-type='${type}'] { --type: ${COLOURS[i % COLOURS.length]}; }`).join('\n'));
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
