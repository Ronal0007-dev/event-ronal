(function () {
  'use strict';

  const key = 'digify-landing-theme';
  const root = document.documentElement;
  let theme = 'light';
  let transitionTimer;

  try {
    if (localStorage.getItem(key) === 'dark') theme = 'dark';
  } catch (error) {
    console.warn('Theme preference could not be read:', error.message);
  }
  root.dataset.landingTheme = theme;

  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.getElementById('landingThemeToggle');
    const icon = toggle.querySelector('i');
    const themeColor = document.querySelector('meta[name="theme-color"]');

    function updateControl() {
      const dark = theme === 'dark';
      const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
      toggle.setAttribute('title', label);
      toggle.setAttribute('aria-pressed', String(dark));
      icon.className = `bi ${dark ? 'bi-sun-fill' : 'bi-moon-stars-fill'}`;
      if (themeColor) themeColor.setAttribute('content', dark ? '#10232d' : '#f5f7f9');
    }

    updateControl();
    toggle.hidden = false;
    toggle.addEventListener('click', () => {
      root.classList.add('landing-theme-changing');
      toggle.classList.remove('is-switching');
      void toggle.offsetWidth;
      toggle.classList.add('is-switching');
      theme = theme === 'light' ? 'dark' : 'light';
      root.dataset.landingTheme = theme;
      updateControl();
      clearTimeout(transitionTimer);
      transitionTimer = setTimeout(() => {
        root.classList.remove('landing-theme-changing');
        toggle.classList.remove('is-switching');
      }, 400);
      try {
        localStorage.setItem(key, theme);
      } catch (error) {
        console.warn('Theme preference could not be saved:', error.message);
      }
    });
  });
})();
