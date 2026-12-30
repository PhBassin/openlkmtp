/**
 * @jest-environment jsdom
 */
import { createElement } from 'react';
import { render, unmountComponentAtNode } from 'react-dom';
import { act } from 'react-dom/test-utils';
import { createMuiTheme, ThemeProvider } from '@material-ui/core/styles';
import Snackbars from '..';

// only the color which Material-UI does not define
const theme = createMuiTheme({ palette: { snackbar: { error: '#d32f2f' } } });

let container;
let onClose;

const show = (autoHideDuration) =>
  act(() => {
    render(
      createElement(
        ThemeProvider,
        { theme },
        createElement(Snackbars, {
          message: 'Oops',
          variant: 'error',
          autoHideDuration,
          OnSnackBarsCloseAlerts: onClose,
        })
      ),
      container
    );
  });

/**
 * Values given by the style sheets to an element. The computed style of jsdom
 * leaves this property out.
 */
const appRegions = (element) =>
  [...document.styleSheets]
    .flatMap(({ cssRules }) => [...cssRules])
    .filter(({ style }) => style?.getPropertyValue('-webkit-app-region'))
    .filter(({ selectorText }) => element.matches(selectorText))
    .map(({ style }) => style.getPropertyValue('-webkit-app-region'));

const wait = (duration) => act(() => jest.advanceTimersByTime(duration));

beforeEach(() => {
  jest.useFakeTimers();
  onClose = jest.fn();
  container = document.body.appendChild(document.createElement('div'));
});

afterEach(() => {
  act(() => {
    unmountComponentAtNode(container);
  });
  container.remove();
  jest.useRealTimers();
});

describe('alert', () => {
  it('closes by itself after its duration', () => {
    show(2500);
    wait(2499);
    expect(onClose).not.toHaveBeenCalled();
    wait(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('without a duration is only closed by its button', () => {
    show(null);
    wait(60 * 60 * 1000);
    act(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
      document.body.click();
    });
    wait(60 * 60 * 1000);
    expect(onClose).not.toHaveBeenCalled();

    act(() => container.querySelector('button').click());
    expect(onClose).toHaveBeenCalled();
  });

  // the drag region of the window takes the clicks of what it contains
  it('is excluded from the drag region of the window', () => {
    show(null);

    const alert = container.firstElementChild;
    const button = container.querySelector('button');

    expect(alert.textContent).toBe('OopsClose');
    expect(alert.contains(button)).toBe(true);
    expect(appRegions(alert)).toEqual(['no-drag']);
    expect([...alert.querySelectorAll('*')].flatMap(appRegions)).toEqual([]);
  });

  it('closes by itself when it replaces one without a duration', () => {
    show(null);
    wait(5000);
    show(2500);
    wait(2500);

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
