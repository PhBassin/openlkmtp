/**
 * Values of `-webkit-app-region` given by the style sheets to an element. The
 * computed style of jsdom leaves this property out.
 *
 * @param {Element} element
 * @return {string[]}
 */
export const appRegions = (element) =>
  [...document.styleSheets]
    .flatMap(({ cssRules }) => [...cssRules])
    .filter(({ style }) => style?.getPropertyValue('-webkit-app-region'))
    .filter(({ selectorText }) => element.matches(selectorText))
    .map(({ style }) => style.getPropertyValue('-webkit-app-region'));
