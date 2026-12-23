/* Event Invite — client-side behaviour (no inline scripts, CSP-friendly) */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* helpers                                                             */
  /* ------------------------------------------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const startupLoader = $('#startupLoader');
  if (startupLoader) {
    let alreadyShown = false;
    try {
      alreadyShown = sessionStorage.getItem('digify-startup-shown') === '1';
      sessionStorage.setItem('digify-startup-shown', '1');
    } catch (error) {
      console.warn('Startup animation preference could not be saved:', error.message);
    }
    if (!alreadyShown) {
      startupLoader.hidden = false;
      setTimeout(() => { startupLoader.hidden = true; }, 2000);
    }
  }

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  function toast(message, type = 'success') {
    const host = $('#toastHost');
    if (!host || !window.bootstrap) return;
    const el = document.createElement('div');
    el.className = `toast align-items-center text-bg-${type} border-0`;
    el.setAttribute('role', 'status');
    el.innerHTML = `<div class="d-flex"><div class="toast-body">${esc(message)}</div>
      <button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Close"></button></div>`;
    host.appendChild(el);
    const t = new bootstrap.Toast(el, { delay: 4500 });
    el.addEventListener('hidden.bs.toast', () => el.remove());
    t.show();
  }

  const pendingGets = new Map();
  function api(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    if (method !== 'GET' || options.body !== undefined || options.form || options.signal) return apiRequest(url, options);
    if (pendingGets.has(url)) return pendingGets.get(url);
    const request = apiRequest(url, options).finally(() => {
      if (pendingGets.get(url) === request) pendingGets.delete(url);
    });
    pendingGets.set(url, request);
    return request;
  }

  /** fetch wrapper: JSON in/out, throws Error(message) on failure, redirects to /login on 401 */
  async function apiRequest(url, { method = 'GET', body, form, signal } = {}) {
    const init = { method, signal, credentials: 'same-origin', headers: { Accept: 'application/json' } };
    if (form) {
      init.body = form;
    } else if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url, init);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      throw new Error('Network error — check your connection and try again.');
    }
    if (signal?.aborted) throw new DOMException('Search superseded', 'AbortError');
    if (res.status === 401) {
      window.location.href = $('.admin-console') ? '/admin/login' : '/login';
      throw new Error('Session expired.');
    }
    let data = {};
    try {
      data = await res.json();
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      /* non-JSON response */
    }
    if (!res.ok || data.ok === false) {
      const err = new Error(data.message || `Request failed (${res.status})`);
      err.data = data;
      throw err;
    }
    if (method.toUpperCase() !== 'GET') pendingGets.clear();
    return data;
  }

  function latestSearchRequest() {
    let controller;
    let revision = 0;
    const cancel = () => {
      revision += 1;
      controller?.abort();
      controller = null;
    };
    return {
      cancel,
      async get(url) {
        cancel();
        const current = revision;
        const request = new AbortController();
        controller = request;
        try {
          const result = await api(url, { signal: request.signal });
          if (current !== revision) throw new DOMException('Search superseded', 'AbortError');
          return result;
        } catch (error) {
          if (request.signal.aborted && error.name !== 'AbortError') {
            throw new DOMException('Search superseded', 'AbortError');
          }
          throw error;
        } finally {
          if (controller === request) controller = null;
        }
      },
    };
  }

  function setBusy(form, busy) {
    const btn = $('button[type="submit"]', form);
    if (!btn) return;
    btn.disabled = busy;
    const spinner = $('.spinner-border', btn);
    if (spinner) spinner.classList.toggle('d-none', !busy);
  }

  function showError(el, message) {
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('d-none', !message);
  }

  function initPackageStore() {
    const form = $('#packagePurchaseForm');
    const history = $('#purchaseHistory');
    if (!form || !history) return;

    const modal = new bootstrap.Modal($('#packagePurchaseModal'));
    const errorBox = $('#packagePurchaseError');
    const notice = $('#purchaseNotice');
    const phone = $('#purchasePhone');
    let refreshTimer;

    function showNotice(message, type) {
      notice.textContent = message;
      notice.className = `alert purchase-notice-${type}`;
    }

    async function refreshPurchases() {
      try {
        const result = await api('/api/payments');
        if (!result.purchases.length) {
          history.innerHTML = '<p class="muted">No package purchases yet.</p>';
        } else {
          const labels = {
            PENDING: 'Waiting for payment',
            PROCESSING: 'Payment processing',
            SUCCESS: 'Paid · credits added',
            FAILED: 'Payment failed',
            CANCELLED: 'Cancelled',
            EXPIRED: 'Expired',
            GRANTED: 'Granted by admin',
          };
          history.innerHTML = result.purchases.map((purchase) => {
            const status = labels[purchase.status] || 'Unknown';
            const date = new Date(purchase.createdAt).toLocaleString();
            const credits = `${purchase.smsCredits} SMS + ${purchase.whatsappCredits} WhatsApp credits`;
            return `<article class="purchase-entry">
              <div class="purchase-entry-copy">
                <strong>${esc(purchase.packageName)} · TSh ${Number(purchase.amount).toLocaleString()}</strong>
                <span class="purchase-entry-meta">${esc(credits)} · ${esc(date)}</span>
              </div>
              <span class="purchase-status purchase-status-${esc(purchase.status.toLowerCase())}">${esc(status)}</span>
            </article>`;
          }).join('');
        }

        const credits = await api('/api/credits');
        const smsBalance = $('[data-credit-value="sms"]');
        const whatsappBalance = $('[data-credit-value="whatsapp"]');
        if (smsBalance) smsBalance.textContent = credits.smsCredits;
        if (whatsappBalance) whatsappBalance.textContent = credits.whatsappCredits;

        if (refreshTimer) clearTimeout(refreshTimer);
        if (result.purchases.some((purchase) => purchase.status === 'PENDING' || purchase.status === 'PROCESSING')) {
          refreshTimer = setTimeout(refreshPurchases, 15000);
        }
      } catch (error) {
        history.innerHTML = `<p class="text-danger">${esc(error.message)}</p>`;
      }
    }

    $$('[data-buy-package]').forEach((button) => {
      button.addEventListener('click', () => {
        showError(errorBox, '');
        $('#purchasePackageCode').value = button.dataset.buyPackage;
        $('#purchasePackageName').textContent = button.dataset.packageName;
        $('#purchasePackageSummary').textContent =
          `TSh ${Number(button.dataset.packageAmount).toLocaleString()} will add ${button.dataset.packageCredits} SMS and ${button.dataset.packageCredits} WhatsApp credits after payment confirmation.`;
        modal.show();
      });
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      showError(errorBox, '');
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }

      const button = $('button[type="submit"]', form);
      const label = $('[data-purchase-submit-label]', button);
      const spinner = $('.spinner-border', button);
      button.disabled = true;
      spinner.classList.remove('d-none');
      label.textContent = 'Sending payment request…';
      try {
        const result = await api('/api/payments', {
          method: 'POST',
          body: { packageCode: $('#purchasePackageCode').value, phone: phone.value.trim() },
        });
        modal.hide();
        showNotice(result.message, 'success');
        toast(result.message, 'info');
        await refreshPurchases();
      } catch (error) {
        showError(errorBox, error.message);
      } finally {
        button.disabled = false;
        spinner.classList.add('d-none');
        label.textContent = 'Confirm & request payment';
      }
    });

    refreshPurchases();
  }

  function initAdminPackageGrants() {
    $$('.admin-package-grant-form').forEach((form) => {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!form.checkValidity()) {
          form.reportValidity();
          return;
        }
        const select = $('select[name="packageCode"]', form);
        const button = $('button[type="submit"]', form);
        const resultBox = $('.admin-grant-result', form);
        button.disabled = true;
        resultBox.textContent = 'Granting credits…';
        resultBox.classList.remove('text-danger', 'text-success');
        try {
          const result = await api(`/api/admin/users/${encodeURIComponent(form.dataset.userId)}/packages`, {
            method: 'POST',
            body: { packageCode: select.value },
          });
          resultBox.textContent = result.message;
          resultBox.classList.add('text-success');
          const sms = form.closest('.admin-user-card').querySelector('[data-admin-sms-credits]');
          const whatsapp = form.closest('.admin-user-card').querySelector('[data-admin-whatsapp-credits]');
          if (sms) sms.textContent = result.smsCredits;
          if (whatsapp) whatsapp.textContent = result.whatsappCredits;
          const list = form.closest('.admin-user-card').querySelector('[data-admin-packages]');
          const existing = Array.from(list.querySelectorAll('[data-package-code]'))
            .find((item) => item.dataset.packageCode === result.package.code && item.dataset.packageName === result.package.name && item.dataset.packageStatus === 'GRANTED');
          if (existing) {
            const count = existing.querySelector('[data-package-count]');
            count.textContent = ` ${Number(count.textContent) + 1}`;
          } else {
            list.querySelector('[data-no-packages]')?.remove();
            const item = document.createElement('li');
            item.dataset.packageCode = result.package.code;
            item.dataset.packageName = result.package.name;
            item.dataset.packageStatus = 'GRANTED';
            const name = document.createElement('span');
            name.textContent = result.package.name;
            const count = document.createElement('span');
            count.dataset.packageCount = '';
            count.textContent = ' 1';
            item.append(name, ' · Granted ·', count);
            list.appendChild(item);
          }
          select.value = '';
        } catch (error) {
          resultBox.textContent = error.message;
          resultBox.classList.add('text-danger');
        } finally {
          button.disabled = false;
        }
      });
    });
  }

  function initContactForm() {
    const form = $('#contactForm');
    const notice = $('#contactNotice');
    const noticeText = $('#contactNoticeText');
    const feedback = $('#contactFeedback');
    if (!form || !notice || !noticeText) return;

    let feedbackModal;
    let feedbackTimer;
    let returnFocus;
    if (feedback && window.bootstrap) {
      feedbackModal = bootstrap.Modal.getOrCreateInstance(feedback);
      feedback.addEventListener('shown.bs.modal', () => {
        feedback.classList.add('contact-feedback-timing');
        $('.contact-feedback-close', feedback).focus();
        feedbackTimer = setTimeout(() => feedbackModal.hide(), 3000);
      });
      feedback.addEventListener('hide.bs.modal', () => {
        clearTimeout(feedbackTimer);
        if (feedback.contains(document.activeElement)) document.activeElement.blur();
      });
      feedback.addEventListener('hidden.bs.modal', () => {
        feedback.classList.remove('contact-feedback-timing');
        if (returnFocus?.isConnected) returnFocus.focus();
      });
    } else {
      console.error('Contact feedback dialog is unavailable.');
    }

    function showFeedback(success, message) {
      noticeText.textContent = message;
      notice.classList.remove('contact-note-success', 'contact-note-error');
      notice.classList.add(success ? 'contact-note-success' : 'contact-note-error');
      if (!feedbackModal) return;
      feedback.classList.toggle('contact-feedback-error', !success);
      $('#contactFeedbackTitle').textContent = success ? 'Message sent' : 'Message not sent';
      $('#contactFeedbackMessage').textContent = message;
      $('#contactFeedbackIcon').className = `bi ${success ? 'bi-check-lg' : 'bi-exclamation-lg'}`;
      feedbackModal.show();
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }

      const button = $('button[type="submit"]', form);
      const label = $('[data-contact-submit-label]', button);
      const spinner = $('.spinner-border', button);
      returnFocus = document.activeElement;
      button.disabled = true;
      label.textContent = 'Sending…';
      spinner.classList.remove('d-none');
      notice.classList.remove('contact-note-success', 'contact-note-error');

      try {
        const result = await api('/contact', { method: 'POST', form: new URLSearchParams(new FormData(form)) });
        form.reset();
        showFeedback(true, result.message);
      } catch (error) {
        showFeedback(false, error.data?.message || 'We could not send your message. Please check your connection and try again.');
      } finally {
        button.disabled = false;
        label.textContent = 'Send message';
        spinner.classList.add('d-none');
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* DASHBOARD: category cards -> create-event modal                     */
  /* ------------------------------------------------------------------ */
  function initTicketDesignPickers() {
    $$('[data-ticket-design-picker]').forEach((picker) => {
      const color = $('[data-ticket-color]', picker);
      let timer;
      color.addEventListener('input', () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          $$('[data-ticket-preview]', picker).forEach((image) => {
            const category = picker.dataset.category ? `&category=${encodeURIComponent(picker.dataset.category)}` : '';
            image.src = `/ticket-preview/${encodeURIComponent(image.dataset.ticketPreview)}?color=${encodeURIComponent(color.value)}${category}&v=8`;
          });
        }, 250);
      });
    });
  }

  function initDashboard() {
    const modalEl = $('#eventModal');
    const modal = new bootstrap.Modal(modalEl);
    const form = $('#eventForm');
    const errBox = $('#eventFormError');
    const grid = $('#templateGrid');
    const fileInput = $('#customBackground');
    const previewWrap = $('#customPreviewWrap');
    const previewImg = $('#customPreview');
    const templateCache = {};
    const colourInput = $('#accentColor');
    const colourReadout = $('#colorReadout');
    const colourBlock = $('#colourBlock');
    const dressCodeToggle = $('#dressCodeEnabled');
    const dressCodeFields = $('#dressCodeFields');
    const swatches = $$('.swatch', colourBlock);
    const bookingLabels = {
      movie: ['Movie screening', 'e.g. Outdoor Movie Night'],
      'sports-marathon': ['Sports & marathon', 'e.g. Dar City Marathon'],
      'comedy-show': ['Comedy show', 'e.g. Friday Laughs Live'],
      'music-concert': ['Music concert', 'e.g. Summer Live Sessions'],
      education: ['Educational event', 'e.g. Skills Workshop'],
      business: ['Business event', 'e.g. Business Leaders Forum'],
    };
    let previewFrame = 0;
    $$('[data-typography-control]', form).forEach((control) => {
      control.addEventListener('input', () => {
        const sizeLabel = control.closest('.typography-control-card')?.querySelector('.typography-size-value');
        if (sizeLabel && control.name.endsWith('Size')) sizeLabel.textContent = `${control.value}px`;
      });
    });

    dressCodeToggle.addEventListener('change', () => dressCodeFields.classList.toggle('d-none', !dressCodeToggle.checked));

    function previewSrc(img) {
      return `${img.dataset.base}?color=${encodeURIComponent(colourInput.value)}`;
    }
    function refreshPreviews() {
      cancelAnimationFrame(previewFrame);
      previewFrame = requestAnimationFrame(() => {
        $$('#templateGrid img[data-dynamic="1"]').forEach((img) => (img.src = previewSrc(img)));
      });
    }
    function setColour(hex) {
      colourInput.value = hex;
      colourReadout.textContent = hex;
      swatches.forEach((s) => s.classList.toggle('selected', s.dataset.color.toLowerCase() === hex.toLowerCase()));
      refreshPreviews();
    }
    function setWeddingFields(category) {
      const isWedding = category === 'wedding';
      const isEngagement = category === 'engagement';
      const isCouple = isWedding || isEngagement;
      const isGraduation = category === 'graduation';
      $('#eventWeddingFields').classList.toggle('d-none', !isCouple);
      $('#eventNonWeddingFields').classList.toggle('d-none', isWedding || isGraduation);
      $('#eventGraduationFields').classList.toggle('d-none', !isGraduation);
      $$('[data-wedding-required]').forEach((input) => { input.required = isCouple; });
      $$('[data-graduation-required]').forEach((input) => { input.required = isGraduation; });
      $('#brideNameLabel').textContent = isEngagement ? "First partner's name" : "Bride's name";
      $('#groomNameLabel').textContent = isEngagement ? "Second partner's name" : "Groom's name";
      $('#hostFamilyLabel').textContent = isEngagement ? 'Opening quotation (optional)' : 'Family / hosts (optional)';
      $('#receptionDetailsLabel').textContent = isEngagement ? 'Closing message (optional)' : 'Reception details (optional)';
      $('#hostFamily').placeholder = isEngagement ? 'A quotation or verse meaningful to you' : 'Together with their families';
      $('#receptionDetails').placeholder = isEngagement ? 'Your presence will make this occasion special.' : 'Reception follows at the same venue';
      $('#eventName').placeholder = isWedding ? 'e.g. Wedding Celebration' : isEngagement ? 'e.g. Engagement Celebration' : isGraduation ? 'e.g. Graduation Celebration' : "e.g. Juma & Neema's celebration";
      const isBookingEvent = Boolean(bookingLabels[category]);
      const bookingDetails = $('#eventBookingDetails');
      bookingDetails.classList.toggle('d-none', !isBookingEvent);
      $('#eventCover').disabled = !isBookingEvent;
      bookingDetails.querySelector('[name="description"]').disabled = !isBookingEvent;
      bookingDetails.querySelectorAll('.booking-detail-fields').forEach((section) => {
        const active = section.dataset.bookingCategory === category;
        section.classList.toggle('d-none', !active);
        section.querySelectorAll('input, textarea, select').forEach((input) => { input.disabled = !active; });
      });
      $$('.invitation-only-field', form).forEach((field) => field.classList.toggle('d-none', isBookingEvent));
      $('#eventNonWeddingFields').classList.toggle('d-none', isBookingEvent || isWedding || isGraduation);
      $('.event-design-panel').classList.toggle('d-none', isBookingEvent);
      const ticketDesignPanel = $('.event-ticket-design-panel');
      ticketDesignPanel.classList.toggle('d-none', !isBookingEvent);
      $$('input', ticketDesignPanel).forEach((input) => { input.disabled = !isBookingEvent; });
      if (isBookingEvent) {
        $('[data-ticket-design-picker]', ticketDesignPanel).dataset.category = category;
        $('[data-ticket-color]', ticketDesignPanel).dispatchEvent(new Event('input'));
      }
      $('.event-create-steps .event-create-step:nth-child(2) strong').textContent = isBookingEvent ? 'Ticket design' : 'Card design';
      $('.event-create-steps .event-create-step:nth-child(2) small').textContent = isBookingEvent ? 'Colour and ticket style' : 'Palette and stationery';
      $('.event-form-section-head p').textContent = isBookingEvent
        ? 'Add complete event information for the public ticket page and attendee tickets.'
        : 'These details will be arranged beautifully on the invitation.';
      const occasionLabel = $(`.category-card[data-category="${category}"]`)?.dataset.label || 'event';
      if (isBookingEvent) $('#eventName').placeholder = bookingLabels[category][1];
      $('#eventModalTitle').textContent = isBookingEvent
        ? `Create ${bookingLabels[category][0]}`
        : `New ${occasionLabel} invitation`;
      $('.event-modal-subtitle').textContent = isBookingEvent
        ? 'Add event details, choose a ticket design, then set prices and capacity.'
        : 'Choose the details, then select a design for your guests.';
      $('[data-event-submit-label]').textContent = isBookingEvent ? 'Create event' : 'Create and add guests';
      if (!form.elements.eventNameFont.dataset.userChosen) {
        form.elements.eventNameFont.value = isCouple || isGraduation ? 'script' : 'editorial';
      }
      if (!form.elements.titleFont.dataset.userChosen) {
        form.elements.titleFont.value = isGraduation ? 'script' : 'editorial';
      }
    }
    swatches.forEach((s) => s.addEventListener('click', () => setColour(s.dataset.color)));
    colourInput.addEventListener('input', () => setColour(colourInput.value));

    async function loadTemplates(category) {
      grid.innerHTML = '<div class="text-muted small">Loading designs…</div>';
      try {
        if (!templateCache[category]) {
          templateCache[category] = (await api(`/api/templates?category=${encodeURIComponent(category)}`)).templates;
        }
        const list = templateCache[category];
        if (!list.length) {
          grid.innerHTML = '<div class="text-muted small">No ready-made designs yet — upload your own background below.</div>';
          return;
        }
        grid.innerHTML = list
          .map(
            (t, i) => {
              const collection = t.category.replace(/-/g, ' ');
              return `<div class="template-option">
                <input type="radio" name="templateId" id="tpl-${t.id}" value="${t.id}" ${i === 0 ? 'checked' : ''}>
                <label for="tpl-${t.id}">
                  <img src="${esc(t.dynamic ? `${t.previewUrl}?color=${encodeURIComponent(colourInput.value)}` : t.previewUrl)}" data-base="${esc(t.previewUrl)}" data-dynamic="${t.dynamic ? 1 : 0}" alt="${esc(t.name)} invitation design" loading="lazy">
                  <span>${esc(t.name)}</span>
                  <small>${esc(collection)} · signature stationery</small>
                </label>
              </div>`;
            }
          )
          .join('');
      } catch (e) {
        grid.innerHTML = `<div class="text-danger small">${esc(e.message)}</div>`;
      }
    }

    function clearCustom() {
      fileInput.value = '';
      fileInput.setCustomValidity('');
      previewWrap.classList.add('d-none');
      grid.classList.remove('dimmed');
      colourBlock.classList.remove('dimmed');
      if (previewImg.src.startsWith('blob:')) URL.revokeObjectURL(previewImg.src);
    }

    $$('.category-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const category = btn.dataset.category;
        form.reset();
        delete form.elements.eventNameFont.dataset.userChosen;
        delete form.elements.titleFont.dataset.userChosen;
        delete form.elements.graduationYear.dataset.userChosen;
        clearCustom();
        showError(errBox, '');
        dressCodeFields.classList.toggle('d-none', !dressCodeToggle.checked);
        $('#category').value = category;
        setWeddingFields(category);
        setColour(btn.dataset.color || '#e4572e');
        if (bookingLabels[category]) {
          grid.innerHTML = '';
        } else {
          loadTemplates(category);
        }
        modal.show();
      });
    });
    form.elements.eventNameFont.addEventListener('change', () => {
      form.elements.eventNameFont.dataset.userChosen = 'true';
    });
    form.elements.titleFont.addEventListener('change', () => {
      form.elements.titleFont.dataset.userChosen = 'true';
    });
    $('#eventDate').addEventListener('change', (event) => {
      if ($('#category').value === 'graduation' && !form.elements.graduationYear.dataset.userChosen && event.target.value) {
        form.elements.graduationYear.value = event.target.value.slice(0, 4);
      }
    });
    form.elements.graduationYear.addEventListener('input', () => {
      form.elements.graduationYear.dataset.userChosen = 'true';
    });

    fileInput.addEventListener('change', () => {
      const file = fileInput.files[0];
      if (!file) return clearCustom();
      if (file.size > 1024 * 1024) {
        clearCustom();
        return showError(errBox, 'That image is larger than 1 MB.');
      }
      showError(errBox, '');
      previewImg.src = URL.createObjectURL(file);
      previewWrap.classList.remove('d-none');
      grid.classList.add('dimmed');
      colourBlock.classList.add('dimmed');
    });
    $('#clearCustom').addEventListener('click', clearCustom);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      showError(errBox, '');
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      setBusy(form, true);
      try {
        const data = await api('/api/events', { method: 'POST', form: new FormData(form) });
        window.location.href = data.redirect;
      } catch (e) {
        showError(errBox, e.message);
        setBusy(form, false);
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* EVENT PAGE: guests, cards, delivery                                 */
  /* ------------------------------------------------------------------ */
  function initTicketTierManager(eventId) {
    const form = $('#ticketTierForm');
    const list = $('#ticketTierList');
    if (!form || !list) return;
    const base = `/api/events/${eventId}/ticket-tiers`;
    const errorBox = $('#ticketTierError');
    const bookingLink = $('#publicBookingLink');
    const bookingAddress = $('#publicBookingAddress');
    if (bookingAddress) bookingAddress.textContent = bookingAddress.href;
    const reviewList = $('#bookingReviewList');
    const complimentaryForm = $('#complimentaryTicketForm');
    const complimentaryError = $('#compTicketError');
    const complimentaryNotice = $('#compTicketNotice');
    const complimentaryTier = $('#compTicketTier');
    const ticketList = $('#issuedTicketList');
    const ticketError = $('#issuedTicketError');
    const ticketPager = $('#issuedTicketPager');
    const ticketPrev = $('#issuedTicketPrev');
    const ticketNext = $('#issuedTicketNext');
    const ticketPageInfo = $('#issuedTicketPageInfo');
    const complimentaryKey = $('#compTicketIdempotencyKey');
    const tierType = $('#newTierType');
    const customTierName = $('#newTierName');
    const customTierNameField = $('#customTierNameField');
    let tiers = [];
    let ticketPage = 1;
    let ticketPages = 1;
    let ticketRequest = 0;
    const newIdempotencyKey = () => {
      if (window.crypto?.randomUUID) return window.crypto.randomUUID();
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    };

    function render() {
      if (complimentaryTier) {
        const selected = complimentaryTier.value;
        complimentaryTier.innerHTML = '<option value="">Choose a tier</option>' + tiers
          .filter((tier) => tier.active)
          .map((tier) => `<option value="${esc(tier.id)}">${esc(tier.name)} · ${tier.available} available</option>`)
          .join('');
        if (tiers.some((tier) => String(tier.id) === selected && tier.active)) complimentaryTier.value = selected;
      }
      if (!tiers.length) {
        list.innerHTML = '<p class="muted">No ticket tiers yet. Add a tier to make the public booking page available.</p>';
        return;
      }
      list.innerHTML = tiers.map((tier) => `
        <article class="ticket-tier-admin ${tier.active ? '' : 'is-inactive'}" data-tier-id="${tier.id}">
          <div class="ticket-tier-admin-head">
            <strong>${esc(tier.name)}</strong>
            <span class="ticket-tier-admin-state">${tier.active ? 'On sale' : 'Off sale'}</span>
          </div>
          <div class="ticket-tier-admin-fields">
            <label>Tier name<input class="form-control" data-tier-name value="${esc(tier.name)}" maxlength="80"></label>
            <label>Price (TSh)<input class="form-control" data-tier-price type="number" min="1" step="1" value="${tier.price}"></label>
            <label>Capacity<input class="form-control" data-tier-capacity type="number" min="1" max="10000000" step="1" value="${tier.capacity}"></label>
            <span class="ticket-tier-count"><strong>${tier.sold}</strong> issued <span aria-hidden="true">·</span> <strong>${tier.reserved}</strong> held <span aria-hidden="true">·</span> <strong>${tier.available}</strong> available</span>
          </div>
          <div class="ticket-tier-admin-actions">
            <button class="btn btn-sm btn-outline-primary" type="button" data-tier-save>Save changes</button>
            <button class="btn btn-sm ${tier.active ? 'btn-outline-danger' : 'btn-outline-success'}" type="button" data-tier-toggle>${tier.active ? 'Take off sale' : 'Put on sale'}</button>
          </div>
        </article>`).join('');
    }

    function renderTickets(result) {
      if (!ticketList) return;
      ticketPage = result.ticketPagination.page;
      ticketPages = result.ticketPagination.pages;
      ticketList.innerHTML = result.tickets.length
        ? `<div class="issued-ticket-list">${result.tickets.map((ticket) => `
          <div class="issued-ticket-row">
            <span><strong>${esc(ticket.name)}</strong><small>${esc(ticket.tierName)} · ${ticket.source === 'TEST' ? 'Test (unpaid)' : ticket.source === 'COMPLIMENTARY' ? 'Complimentary' : 'Paid'}</small><small>Attendance: ${esc(ticket.attendanceStatus)} · WhatsApp: ${esc(ticket.whatsappStatus || 'NOT_SENT')}</small></span>
            <span class="issued-ticket-contact"><small>+${esc(ticket.phone)}</small>${ticket.ticketUrl ? `<a href="${esc(ticket.ticketUrl)}" target="_blank" rel="noopener noreferrer">Open ticket <span class="visually-hidden">for ${esc(ticket.name)}</span><i class="bi bi-arrow-up-right" aria-hidden="true"></i></a>` : '<small>Ticket unavailable</small>'}</span>
          </div>`).join('')}</div>`
        : '<p class="muted">No confirmed tickets yet.</p>';
      ticketPager.hidden = result.ticketPagination.total === 0;
      ticketPageInfo.textContent = `${result.ticketPagination.total} tickets · page ${ticketPage} of ${ticketPages}`;
    }

    function setTicketPagerBusy(busy) {
      ticketPrev.disabled = busy || ticketPage <= 1;
      ticketNext.disabled = busy || ticketPage >= ticketPages;
    }

    async function loadTicketPage(page) {
      const request = ++ticketRequest;
      setTicketPagerBusy(true);
      try {
        const result = await api(`${base}?ticketPage=${encodeURIComponent(page)}`);
        if (request === ticketRequest) {
          renderTickets(result);
          showError(ticketError, '');
        }
        return result;
      } finally {
        if (request === ticketRequest) setTicketPagerBusy(false);
      }
    }

    async function refresh(page = ticketPage) {
      const result = await loadTicketPage(page);
      tiers = result.tiers;
      if (result.bookingUrl && bookingLink) bookingLink.href = result.bookingUrl;
      if (result.bookingUrl && bookingAddress) {
        bookingAddress.href = result.bookingUrl;
        bookingAddress.textContent = bookingAddress.href;
      }
      if (reviewList) {
        reviewList.innerHTML = result.reviews.length
          ? `<div class="ticket-tier-reviews"><strong>Payment review needed</strong><p>These payments arrived after their ticket holds expired. Contact the attendee before issuing a ticket.</p>
            ${result.reviews.map((booking) => `<div class="ticket-review-row"><span><b>${esc(booking.customerName)}</b> · ${esc(booking.tierName)} · TSh ${Number(booking.amount).toLocaleString('en-US')}</span>
              <span>+${esc(booking.phoneNumber)} · ${esc(booking.reference)}</span></div>`).join('')}</div>`
          : '';
      }
      render();
    }

    ticketPrev.addEventListener('click', () => {
      loadTicketPage(ticketPage - 1).catch((error) => showError(ticketError, error.message));
    });
    ticketNext.addEventListener('click', () => {
      loadTicketPage(ticketPage + 1).catch((error) => showError(ticketError, error.message));
    });

    function updateTierType() {
      const custom = tierType.value === 'custom';
      customTierNameField.classList.toggle('d-none', !custom);
      customTierName.disabled = !custom;
    }
    tierType.addEventListener('change', updateTierType);
    updateTierType();

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      showError(errorBox, '');
      if (!form.reportValidity()) return;
      const submit = $('button[type="submit"]', form);
      submit.disabled = true;
      $('.spinner-border', submit)?.classList.remove('d-none');
      try {
        const values = Object.fromEntries(new FormData(form).entries());
        if (tierType.value !== 'custom') values.name = tierType.value;
        await api(base, { method: 'POST', body: values });
        form.reset();
        updateTierType();
        await refresh();
      } catch (error) {
        showError(errorBox, error.message);
      } finally {
        submit.disabled = false;
        $('.spinner-border', submit)?.classList.add('d-none');
      }
    });

    if (complimentaryForm && complimentaryKey) {
      complimentaryKey.value = newIdempotencyKey();
      complimentaryForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        showError(complimentaryError, '');
        complimentaryNotice.classList.add('d-none');
        if (!complimentaryForm.reportValidity()) return;
        const submit = $('button[type="submit"]', complimentaryForm);
        submit.disabled = true;
        $('.spinner-border', submit)?.classList.remove('d-none');
        try {
          const result = await api(`/api/events/${eventId}/complimentary-tickets`, {
            method: 'POST',
            body: Object.fromEntries(new FormData(complimentaryForm)),
          });
          complimentaryNotice.innerHTML = `${esc(result.message)} <a href="${esc(result.ticketUrl)}" target="_blank" rel="noopener noreferrer">Open ticket</a>.`;
          complimentaryNotice.classList.remove('d-none');
          complimentaryForm.reset();
          complimentaryKey.value = newIdempotencyKey();
          await refresh(1);
        } catch (error) {
          showError(complimentaryError, error.message);
        } finally {
          submit.disabled = false;
          $('.spinner-border', submit)?.classList.add('d-none');
        }
      });
    }

    list.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-tier-save], [data-tier-toggle]');
      if (!button) return;
      const row = button.closest('[data-tier-id]');
      const tier = tiers.find((item) => String(item.id) === row.dataset.tierId);
      if (!tier) return;
      showError(errorBox, '');
      button.disabled = true;
      try {
        if (button.hasAttribute('data-tier-save')) {
          await api(`${base}/${encodeURIComponent(tier.id)}`, {
            method: 'PUT',
            body: {
              name: $('[data-tier-name]', row).value,
              price: $('[data-tier-price]', row).value,
              capacity: $('[data-tier-capacity]', row).value,
            },
          });
        } else if (tier.active) {
          await api(`${base}/${encodeURIComponent(tier.id)}`, { method: 'DELETE' });
        } else {
          await api(`${base}/${encodeURIComponent(tier.id)}`, {
            method: 'PUT',
            body: { name: tier.name, price: tier.price, capacity: tier.capacity, active: true },
          });
        }
        await refresh();
      } catch (error) {
        showError(errorBox, error.message);
      } finally {
        button.disabled = false;
      }
    });

    refresh().catch((error) => showError(errorBox, error.message));
  }

  function initPublicBookingPage() {
    const form = $('#publicBookingForm');
    const root = $('.public-booking-page');
    if (!form || !root) return;
    const token = root.dataset.bookingToken;
    const errorBox = $('#publicBookingError');
    const submit = $('#publicBookingSubmit');
    const buttonLabel = $('[data-booking-submit-label]', submit);
    const ticketChoices = $$('input[name="tierId"]', form);
    const idempotencyInput = $('#bookingIdempotencyKey');
    const resultModal = new bootstrap.Modal($('#bookingResultModal'));
    const resultTitle = $('#bookingResultTitle');
    const resultMessage = $('#bookingResultMessage');
    const resultTicketLink = $('#bookingResultTicketLink');
    const resultContent = $('#bookingResultContent');
    const resultIcon = $('#bookingResultIcon i');
    $('#bookingResultModal').addEventListener('hide.bs.modal', () => {
      if ($('#bookingResultModal').contains(document.activeElement)) document.activeElement.blur();
    });
    $('#bookingResultModal').addEventListener('hidden.bs.modal', () => submit.focus());
    function showBookingResult(title, message, ticketUrl, state = 'error') {
      resultTitle.textContent = title;
      resultMessage.textContent = message;
      resultContent.dataset.state = state;
      resultIcon.className = `bi ${state === 'success' ? 'bi-check-circle' : state === 'warning' ? 'bi-exclamation-circle' : 'bi-x-circle'}`;
      resultTicketLink.hidden = !ticketUrl;
      if (ticketUrl) resultTicketLink.href = ticketUrl;
      resultModal.show();
    }
    function whatsappDeliveryMessage(status) {
      if (status === 'PENDING') return 'WhatsApp delivery is queued.';
      if (status === 'SENT') return 'Your ticket was accepted by the WhatsApp provider.';
      if (status === 'FAILED') return 'WhatsApp delivery failed. Download your ticket here or contact the organiser.';
      return 'WhatsApp delivery was not queued. Download your ticket here or contact the organiser.';
    }
    let deliveryMonitor = 0;
    function monitorWhatsApp(reference, ticketUrl, baseMessage, deliveryStatus) {
      const monitor = ++deliveryMonitor;
      if (deliveryStatus !== 'PENDING' || !reference) return;
      let attempts = 0;
      const update = async () => {
        if (monitor !== deliveryMonitor) return;
        attempts += 1;
        try {
          const result = await api(`/booking/status/${encodeURIComponent(reference)}`);
          if (monitor !== deliveryMonitor) return;
          const pendingTooLong = result.whatsappStatus === 'PENDING' && attempts >= 36;
          const delivery = pendingTooLong
            ? 'WhatsApp delivery is still pending. You can download your ticket here.'
            : whatsappDeliveryMessage(result.whatsappStatus);
          statusBox.className = `alert ${result.whatsappStatus === 'FAILED' ? 'alert-warning' : 'alert-success'} mt-3`;
          statusBox.innerHTML = `${esc(baseMessage)} ${esc(delivery)} <a href="${esc(ticketUrl)}">Open your QR ticket</a>.`;
          if ($('#bookingResultModal').classList.contains('show')) resultMessage.textContent = `${baseMessage} ${delivery}`;
          if (result.whatsappStatus === 'PENDING' && !pendingTooLong) window.setTimeout(update, 5000);
        } catch (error) {
          if (monitor !== deliveryMonitor) return;
          statusBox.className = 'alert alert-warning mt-3';
          statusBox.innerHTML = `Could not check WhatsApp delivery: ${esc(error.message)} <a href="${esc(ticketUrl)}">Open your QR ticket</a>.`;
          if ($('#bookingResultModal').classList.contains('show')) {
            resultMessage.textContent = `${baseMessage} Could not check WhatsApp delivery: ${error.message}`;
          }
        }
      };
      window.setTimeout(update, 5000);
    }
    const newIdempotencyKey = () => {
      if (window.crypto?.randomUUID) return window.crypto.randomUUID();
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    };
    idempotencyInput.value = newIdempotencyKey();
    const statusBox = document.createElement('div');
    statusBox.id = 'publicBookingStatus';
    statusBox.className = 'alert d-none mt-3';
    statusBox.setAttribute('role', 'status');
    statusBox.setAttribute('aria-live', 'polite');
    form.appendChild(statusBox);

    if (buttonLabel) buttonLabel.textContent = 'Continue to payment';

    async function checkStatus(reference) {
      const result = await api(`/booking/status/${encodeURIComponent(reference)}`);
      if (result.status === 'CONFIRMED' && result.ticketUrl) {
        statusBox.className = 'alert alert-success mt-3';
        statusBox.innerHTML = `Ticket confirmed for ${esc(result.eventName)}. <a href="${esc(result.ticketUrl)}">Open your QR ticket</a>.`;
        const message = result.testPayment ? 'No money was charged. Your test ticket is ready.' : 'Your payment was verified and your ticket is ready.';
        showBookingResult(result.testPayment ? 'Test payment successful' : 'Payment successful',
          `${message} ${whatsappDeliveryMessage(result.whatsappStatus)}`, result.ticketUrl, 'success');
        monitorWhatsApp(reference, result.ticketUrl, message, result.whatsappStatus);
        submit.disabled = false;
        return true;
      }
      if (['FAILED', 'CANCELLED', 'EXPIRED'].includes(result.status)) {
        statusBox.className = 'alert alert-danger mt-3';
        statusBox.textContent = `This booking is ${result.status.toLowerCase()}. No ticket was confirmed. Please try again or contact the organiser.`;
        showBookingResult('Payment failed', statusBox.textContent);
        submit.disabled = false;
        idempotencyInput.value = newIdempotencyKey();
        return true;
      }
      if (result.status === 'REVIEW') {
        statusBox.className = 'alert alert-warning mt-3';
        statusBox.textContent = 'Your payment needs to be checked by the event organiser before a ticket can be confirmed. Please contact the organiser and share your booking reference.';
        showBookingResult('Payment needs review', statusBox.textContent, null, 'warning');
        submit.disabled = false;
        return true;
      }
      statusBox.className = 'alert alert-info mt-3';
      statusBox.textContent = 'Waiting for SplashPay to verify your payment. Keep this page open; your ticket will appear here when confirmed.';
      return false;
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      deliveryMonitor += 1;
      showError(errorBox, '');
      statusBox.classList.add('d-none');
      if (!form.checkValidity()) {
        const invalid = form.querySelector(':invalid');
        const label = invalid?.labels?.[0]?.textContent.trim();
        return showBookingResult('Booking failed', `${label ? `${label}: ` : ''}${invalid?.validationMessage || 'Check your booking details and try again.'}`);
      }
      const selected = ticketChoices.find((choice) => choice.checked);
      if (!selected) {
        showError(errorBox, 'Choose an available ticket tier.');
        return showBookingResult('Booking failed', 'Choose an available ticket tier.');
      }
      submit.disabled = true;
      $('.spinner-border', submit)?.classList.remove('d-none');
      try {
        const values = Object.fromEntries(new FormData(form).entries());
        const result = await api(`/book/${encodeURIComponent(token)}/reservations`, { method: 'POST', body: values });
        statusBox.className = `alert ${result.status === 'CONFIRMED' ? 'alert-success' : 'alert-info'} mt-3`;
        statusBox.classList.remove('d-none');
        if (result.ticketUrl) {
          statusBox.innerHTML = `${esc(result.message)} <a href="${esc(result.ticketUrl)}">Open your QR ticket</a>.`;
          showBookingResult(result.testPayment ? 'Test payment successful' : 'Payment successful',
            `${result.message} ${whatsappDeliveryMessage(result.whatsappStatus)}`, result.ticketUrl, 'success');
          monitorWhatsApp(result.reference, result.ticketUrl, result.message, result.whatsappStatus);
          submit.disabled = false;
          return;
        }
        statusBox.textContent = `${result.message} Booking reference: ${result.reference}.`;
        if (result.reference) {
          let attempts = 0;
          const poll = async () => {
            attempts += 1;
            try {
              const finished = await checkStatus(result.reference);
              statusBox.classList.remove('d-none');
              if (!finished && attempts < 240) window.setTimeout(poll, 5000);
              else if (attempts >= 240 && !finished) {
                submit.disabled = false;
                showBookingResult('Payment still pending', 'Payment verification timed out. Contact the organiser with your booking reference before trying again.', null, 'warning');
              }
            } catch (error) {
              showError(errorBox, error.message);
              showBookingResult('Booking status unavailable', error.message);
              submit.disabled = false;
            }
          };
          window.setTimeout(poll, 5000);
        } else {
          submit.disabled = false;
        }
      } catch (error) {
        showError(errorBox, error.message);
        showBookingResult('Booking failed', error.message);
        submit.disabled = false;
      } finally {
        $('.spinner-border', submit)?.classList.add('d-none');
      }
    });
  }

  function initSalesDashboard(eventId) {
    const root = $('#salesDashboard');
    if (!root) return;
    const summaryBox = $('#salesSummary');
    const insightBox = $('#salesInsight');
    const tierBox = $('#salesTiers');
    const attendeeBox = $('#salesAttendees');
    const search = $('#salesSearch');
    const tierFilter = $('#salesTierFilter');
    const prev = $('#salesPrev');
    const next = $('#salesNext');
    const pageInfo = $('#salesPageInfo');
    const errorBox = $('#salesError');
    const attendeeModal = $('#attendeeDetailsModal');
    const money = (value) => `TSh ${Number(value).toLocaleString('en-US')}`;
    const paymentLabels = { PAID: 'Paid', COMPLIMENTARY: 'Complimentary', TEST: 'Test (unpaid)' };
    const attendeeDate = (value) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    let page = 1;
    let timer = null;
    let filterBuilt = false;
    let visibleAttendees = [];
    const salesRequest = latestSearchRequest();

    async function load() {
      clearTimeout(timer);
      showError(errorBox, '');
      const params = new URLSearchParams({ page });
      if (tierFilter.value) params.set('tierId', tierFilter.value);
      if (search.value.trim()) params.set('q', search.value.trim());
      try {
        const { summary, tiers, attendees, total, pageSize } = await salesRequest.get(`/api/events/${eventId}/ticket-sales?${params}`);
        summaryBox.innerHTML = [
          ['Money collected', money(summary.revenue), `${summary.paidTickets} paid ticket${summary.paidTickets === 1 ? '' : 's'}`],
          ['Tickets available', summary.available.toLocaleString('en-US'), `of ${summary.capacity.toLocaleString('en-US')} total capacity`],
          ['Complimentary', summary.complimentaryTickets.toLocaleString('en-US'), 'issued free'],
          ['Awaiting payment', summary.pendingPayments.toLocaleString('en-US'), 'pending checkouts'],
        ].map(([label, value, note]) => `<div class="sales-stat"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></div>`).join('');
        insightBox.innerHTML = summary.bestSeller
          ? `<strong>Best seller: ${esc(summary.bestSeller.name)}</strong> — ${summary.bestSeller.tickets} ticket${summary.bestSeller.tickets === 1 ? '' : 's'} (${summary.bestSeller.share}% of paid sales)${summary.topRevenue && summary.topRevenue.name !== summary.bestSeller.name ? `. Highest earner: ${esc(summary.topRevenue.name)} at ${money(summary.topRevenue.revenue)}.` : '.'}`
          : 'No paid sales yet. Insights appear after the first ticket is bought.';
        if (summary.testTickets) insightBox.innerHTML += `<br><small class="muted">${summary.testTickets} test ticket(s) are excluded from money collected.</small>`;
        const maxPaid = Math.max(1, ...tiers.map((tier) => tier.paid));
        tierBox.innerHTML = tiers.length
          ? `<div class="sales-records" role="table" aria-label="Ticket performance">
            <div class="sales-tier-grid sales-tier-head" role="row"><span role="columnheader">Ticket type</span><span role="columnheader">Price</span><span role="columnheader">Issued</span><span role="columnheader">Available</span><span role="columnheader">Collected</span></div>${tiers.map((tier) => `
            <div class="sales-tier-grid ${tier.id === summary.bestSellerId ? 'is-top' : ''}" role="row">
              <span role="cell" data-label="Ticket type"><b>${esc(tier.name)}</b>${tier.id === summary.bestSellerId ? ' <em class="sales-top-badge">Top seller</em>' : ''}${tier.active ? '' : ' <small class="muted">(off sale)</small>'}
                <i class="sales-bar"><i style="width:${Math.round((tier.paid / maxPaid) * 100)}%"></i></i></span>
              <span role="cell" data-label="Price">${money(tier.price)}</span>
              <span role="cell" data-label="Issued">${tier.paid + tier.complimentary + tier.test} <small class="muted">/ ${tier.capacity} (${tier.soldPercent}%)</small></span>
              <span role="cell" data-label="Available">${tier.available}${tier.reserved ? ` <small class="muted">(${tier.reserved} held)</small>` : ''}</span>
              <span role="cell" data-label="Collected"><b>${money(tier.revenue)}</b></span>
            </div>`).join('')}</div>`
          : '<p class="muted">Add a ticket price to start tracking sales.</p>';
        if (!filterBuilt) {
          tierFilter.innerHTML = '<option value="">All ticket types</option>' + tiers.map((tier) => `<option value="${esc(tier.id)}">${esc(tier.name)}</option>`).join('');
          filterBuilt = true;
        }
        visibleAttendees = attendees;
        attendeeBox.innerHTML = attendees.length
          ? `<div class="sales-attendee-list sales-records" role="table" aria-label="Confirmed attendees">
            <div class="sales-attendee-row sales-record-head" role="row"><span role="columnheader">Attendee</span><span role="columnheader">Ticket type</span><span class="sales-attendee-extra" role="columnheader">Amount &amp; date</span><span class="sales-attendee-extra" role="columnheader">Attendance</span><span class="sales-attendee-action" role="columnheader">Details</span></div>${attendees.map((a, index) => `
            <div class="sales-attendee-row" role="row">
              <span role="cell" data-label="Attendee"><strong>${esc(a.name)}</strong><small class="sales-attendee-extra">+${esc(a.phone)}</small><small class="sales-attendee-extra sales-reference">${esc(a.reference)}</small></span>
              <span role="cell" data-label="Ticket type">${esc(a.tierName)}<small class="sales-attendee-extra">${esc(paymentLabels[a.type] || a.type)}</small></span>
              <span class="sales-attendee-extra" role="cell" data-label="Amount &amp; date">${a.type === 'PAID' ? money(a.amount) : '—'}<small>${attendeeDate(a.purchasedAt)}</small></span>
              <span class="sales-attendee-extra" role="cell" data-label="Attendance">${esc(a.attendanceStatus)}</span>
              <span class="sales-attendee-action" role="cell"><button type="button" class="btn btn-sm btn-outline-primary" data-attendee-index="${index}" data-bs-toggle="modal" data-bs-target="#attendeeDetailsModal" aria-label="View details for ${esc(a.name)}">View</button></span>
            </div>`).join('')}</div>`
          : '<p class="muted">No attendees match.</p>';
        const pages = Math.max(1, Math.ceil(total / pageSize));
        pageInfo.textContent = `${total} attendee${total === 1 ? '' : 's'} · page ${page} of ${pages}`;
        prev.disabled = page <= 1;
        next.disabled = page >= pages;
      } catch (error) {
        if (error.name !== 'AbortError') showError(errorBox, error.message);
      }
    }

    attendeeBox.addEventListener('click', (event) => {
      const button = event.target.closest('[data-attendee-index]');
      if (!button) return;
      const attendee = visibleAttendees[Number(button.dataset.attendeeIndex)];
      if (!attendee) return;
      const values = {
        attendeeDetailName: attendee.name,
        attendeeDetailTier: attendee.tierName,
        attendeeDetailPhone: `+${attendee.phone}`,
        attendeeDetailEmail: attendee.email || 'Not provided',
        attendeeDetailWhatsApp: attendee.whatsappNumber ? `+${attendee.whatsappNumber}` : 'Not provided',
        attendeeDetailDelivery: attendee.whatsappStatus || 'NOT_SENT',
        attendeeDetailReference: attendee.reference,
        attendeeDetailPaymentType: paymentLabels[attendee.type] || attendee.type,
        attendeeDetailAmount: attendee.type === 'PAID' ? money(attendee.amount) : '—',
        attendeeDetailDate: attendeeDate(attendee.purchasedAt),
        attendeeDetailAttendance: attendee.attendanceStatus,
      };
      Object.entries(values).forEach(([id, value]) => { document.getElementById(id).textContent = value; });
      const ticketLink = $('#attendeeDetailTicket');
      ticketLink.classList.toggle('d-none', !attendee.ticketUrl);
      if (attendee.ticketUrl) ticketLink.href = attendee.ticketUrl;
      else ticketLink.removeAttribute('href');
    });
    attendeeModal.addEventListener('hide.bs.modal', () => {
      if (attendeeModal.contains(document.activeElement)) document.activeElement.blur();
    });
    $('#salesRefresh').addEventListener('click', load);
    tierFilter.addEventListener('change', () => { page = 1; load(); });
    search.addEventListener('input', () => {
      salesRequest.cancel();
      clearTimeout(timer);
      page = 1;
      timer = setTimeout(load, 300);
    });
    prev.addEventListener('click', () => { page -= 1; load(); });
    next.addEventListener('click', () => { page += 1; load(); });
    load();
  }

  function initEventPage() {
    const root = $('#eventPage');
    const eventId = root.dataset.eventId;
    const base = `/api/events/${eventId}`;
    const PAGE_SIZE = 20;
    initTicketTierManager(eventId);
    initSalesDashboard(eventId);
    if (root.dataset.bookingEvent === 'true') {
      const editForm = $('#editEventForm');
      const studioLayout = $('.studio-layout', editForm);
      Array.from(studioLayout.children).forEach((section) => {
        if (section.id === 'editEventError' || section.id === 'editEventNameField' || section.id === 'bookingEventEditFields') return;
        section.classList.add('d-none');
        section.querySelectorAll('input, textarea, select, button').forEach((control) => { control.disabled = true; });
      });
      editForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const errorBox = $('#editEventError');
        showError(errorBox, '');
        if (!editForm.checkValidity()) {
          editForm.reportValidity();
          return;
        }
        setBusy(editForm, true);
        try {
          const result = await api(base, { method: 'PATCH', form: new FormData(editForm) });
          toast(result.message);
          window.location.reload();
        } catch (error) {
          showError(errorBox, error.message);
          setBusy(editForm, false);
        }
      });
      const deleteButton = $('#btnDeleteEvent');
      if (deleteButton) {
        deleteButton.addEventListener('click', async () => {
          if (!window.confirm('Delete this event, all ticket records and generated tickets? This cannot be undone.')) return;
          deleteButton.disabled = true;
          try {
            const result = await api(base, { method: 'DELETE' });
            window.location.href = result.redirect;
          } catch (error) {
            deleteButton.disabled = false;
            toast(error.message, 'danger');
          }
        });
      }
      return;
    }

    const state = { guests: [], busy: {}, page: 1, pages: 1, total: 0, filteredCount: 0, query: '', selected: new Set(), timer: null, searchTimer: null };
    const guestRequest = latestSearchRequest();

    const rowsEl = $('#guestRows');
    const countEl = $('#guestCount');
    const rangeEl = $('#guestRange');
    const pagerEl = $('#pager');

    const pill = (status, label) => `<span class="status-pill st-${esc(status)}">${esc(label || status.replace('_', ' '))}</span>`;
    const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' }) : '');

    function render() {
      const cardError = $('#cardGenerationError');
      cardError.textContent = state.busy.cardError || '';
      cardError.classList.toggle('d-none', !state.busy.cardError);
      const list = state.guests;
      const pages = Math.max(1, state.pages);

      if (!state.total) {
        rowsEl.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-5"><i class="bi bi-people fs-1 d-block mb-2"></i>No guests yet. Add one or upload a CSV/Excel list.</td></tr>';
      } else if (!list.length) {
        rowsEl.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-4">No guests match your search.</td></tr>';
      } else {
        rowsEl.innerHTML = list
          .map(
            (g) => `<tr data-id="${g.id}">
              <td><input class="form-check-input row-check" type="checkbox" value="${g.id}" ${state.selected.has(g.id) ? 'checked' : ''} aria-label="Select ${esc(g.guestName)}"></td>
              <td class="fw-semibold">${esc(g.guestName)}</td>
              <td class="text-nowrap">+${esc(g.phoneNumber)}</td>
              <td>              ${g.cardUrl ? `<img class="card-thumb" src="${esc(g.cardUrl)}" alt="Card for ${esc(g.guestName)}" data-card="${esc(g.cardUrl)}" data-name="${esc(g.guestName)}" loading="lazy">` : state.busy.cardError ? '<span class="status-pill st-FAILED">Generation failed</span>' : '<span class="status-pill st-PENDING"><span class="spinner-border spinner-border-sm"></span> Pending</span>'}
                <span class="badge text-bg-light border ms-1">${esc(g.cardType)}</span></td>
              <td>${pill(g.smsStatus)}</td>
              <td>${pill(g.whatsappStatus)}</td>
              <td>${g.attendanceStatus === 'ATTENDED' ? pill('ATTENDED', `Attended ${fmtTime(g.checkedInAt)}`) : pill('INVITED', 'Invited')}</td>
              <td class="text-end text-nowrap">
                ${g.cardUrl ? `<a class="btn btn-sm btn-outline-secondary" href="${esc(g.cardUrl)}" download title="Download card"><i class="bi bi-download"></i></a>` : ''}
                <button class="btn btn-sm btn-outline-danger btn-del" data-id="${g.id}" data-name="${esc(g.guestName)}" title="Remove guest"><i class="bi bi-trash"></i></button>
              </td>
            </tr>`
          )
          .join('');
      }

      countEl.textContent = `${state.filteredCount} guest${state.filteredCount === 1 ? '' : 's'}${state.query ? ' found' : ''}`;
      const firstVisible = state.filteredCount ? (state.page - 1) * PAGE_SIZE + 1 : 0;
      const lastVisible = Math.min(state.page * PAGE_SIZE, state.filteredCount);
      rangeEl.textContent = `Showing ${firstVisible}–${lastVisible} of ${state.filteredCount} guest${state.filteredCount === 1 ? '' : 's'}`;
      pagerEl.innerHTML =
        pages > 1
          ? `<button class="btn btn-outline-secondary" data-page="${state.page - 1}" ${state.page === 1 ? 'disabled' : ''}>‹</button>
             <button class="btn btn-outline-secondary disabled">${state.page} / ${pages}</button>
             <button class="btn btn-outline-secondary" data-page="${state.page + 1}" ${state.page === pages ? 'disabled' : ''}>›</button>`
          : '';
      $('#selectAll').checked = list.length > 0 && list.every((g) => state.selected.has(g.id));
    }

    async function loadStats() {
      try {
        const { stats } = await api(`${base}/stats`);
        $$('[data-stat]').forEach((el) => {
          const k = el.dataset.stat;
          el.textContent = k === 'attended' ? `${stats.attended}/${stats.total}` : stats[k] ?? 0;
        });
        $('#thankYouAttendeeCount').textContent = stats.attended;
        $('#btnOpenThankYou').disabled = stats.attended === 0;
      } catch (_) {
        /* non-critical */
      }
    }

    async function refresh() {
      clearTimeout(state.timer);
      clearTimeout(state.searchTimer);
      try {
        const query = new URLSearchParams({ page: String(state.page), q: state.query });
        const data = await guestRequest.get(`${base}/guests?${query}`);
        state.guests = data.guests;
        state.busy = data.busy;
        state.page = data.page;
        state.pages = data.pages;
        state.total = data.total;
        state.filteredCount = data.filteredCount;
        render();
        loadStats();
      } catch (e) {
        if (e.name === 'AbortError') return;
        if (e.message !== 'Session expired.') toast(e.message, 'danger');
      }
      const active =
        state.busy.cards || state.busy.sending ||
        state.guests.some((g) => (!g.cardUrl && !state.busy.cardError) || g.smsStatus === 'PENDING' || g.whatsappStatus === 'PENDING');
      state.timer = setTimeout(refresh, active ? 2500 : 20000);
    }

    /* ---- table interactions ---- */
    $('#guestSearch').addEventListener('input', (e) => {
      guestRequest.cancel();
      clearTimeout(state.timer);
      state.query = e.target.value;
      state.page = 1;
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(refresh, 300);
    });
    pagerEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-page]');
      if (!b || b.disabled) return;
      state.page = Number(b.dataset.page);
      refresh();
    });
    $('#selectAll').addEventListener('change', (e) => {
      const list = state.guests;
      list.forEach((g) => (e.target.checked ? state.selected.add(g.id) : state.selected.delete(g.id)));
      render();
    });
    rowsEl.addEventListener('change', (e) => {
      if (!e.target.classList.contains('row-check')) return;
      const id = Number(e.target.value);
      e.target.checked ? state.selected.add(id) : state.selected.delete(id);
      $('#selectAll').checked = false;
    });
    rowsEl.addEventListener('click', async (e) => {
      const thumb = e.target.closest('.card-thumb');
      if (thumb) {
        $('#cardModalTitle').textContent = thumb.dataset.name;
        $('#cardModalImg').src = thumb.dataset.card;
        $('#cardModalDownload').href = thumb.dataset.card;
        bootstrap.Modal.getOrCreateInstance($('#cardModal')).show();
        return;
      }
      const del = e.target.closest('.btn-del');
      if (del && window.confirm(`Remove ${del.dataset.name} from this event? Their QR card will stop working.`)) {
        try {
          await api(`${base}/guests/${del.dataset.id}`, { method: 'DELETE' });
          state.selected.delete(Number(del.dataset.id));
          toast('Guest removed.');
          refresh();
        } catch (err) {
          toast(err.message, 'danger');
        }
      }
    });

    /* ---- add guest ---- */
    const guestForm = $('#guestForm');
    guestForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = $('#guestFormError');
      showError(err, '');
      const fd = new FormData(guestForm);
      setBusy(guestForm, true);
      try {
        await api(`${base}/guests`, {
          method: 'POST',
          body: { guestName: fd.get('guestName'), honorific: fd.get('honorific'), phoneNumber: fd.get('phoneNumber'), cardType: fd.get('cardType') },
        });
        toast('Guest added and card created.');
        guestForm.reset();
        $('#guestName').focus();
        refresh();
      } catch (e) {
        showError(err, e.message);
      } finally {
        setBusy(guestForm, false);
      }
    });
    $('#guestModal').addEventListener('shown.bs.modal', () => $('#guestName').focus());

    /* ---- bulk upload ---- */
    const bulkForm = $('#bulkForm');
    bulkForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = $('#bulkError');
      const report = $('#bulkReport');
      showError(err, '');
      report.classList.add('d-none');
      const file = $('#bulkFile').files[0];
      if (!file) return showError(err, 'Please choose a file first.');
      const fd = new FormData();
      fd.append('file', file);
      setBusy(bulkForm, true);
      try {
        const r = await api(`${base}/guests/bulk`, { method: 'POST', form: fd });
        const problems = r.errors.map((x) => `<li>Row ${x.line}: ${esc(x.reason)}</li>`).join('');
        report.innerHTML = `<div class="alert alert-${r.imported ? 'success' : 'warning'} mb-2">Imported <strong>${r.imported}</strong> guest(s)${r.skipped ? `, skipped <strong>${r.skipped}</strong>` : ''}. Cards are being generated…</div>
          ${problems ? `<ul class="text-danger ps-3 mb-0">${problems}</ul>` : ''}`;
        report.classList.remove('d-none');
        bulkForm.reset();
        refresh();
      } catch (e) {
        showError(err, e.message);
      } finally {
        setBusy(bulkForm, false);
      }
    });

    /* ---- generate cards ---- */
    const generateButton = $('#btnGenerate');
    generateButton.addEventListener('click', async () => {
      const regenerate = Boolean(state.busy.cardError) || (state.guests.length > 0 && state.guests.every((g) => g.cardUrl));
      if (regenerate && !state.busy.cardError && !window.confirm('All cards already exist. Regenerate every card (e.g. after changing event details)?')) return;
      generateButton.disabled = true;
      try {
        const r = await api(`${base}/generate-cards`, { method: 'POST', body: { force: regenerate } });
        toast(r.message, r.started ? 'success' : 'warning');
        refresh();
      } catch (e) {
        toast(e.message, 'danger');
      } finally {
        generateButton.disabled = false;
      }
    });

    /* ---- send invitations ---- */
    const sendForm = $('#sendForm');
    const sendModalEl = $('#sendModal');
    sendModalEl.addEventListener('show.bs.modal', async () => {
      showError($('#sendError'), '');
      const n = state.selected.size;
      $('#selectedOnlyWrap').classList.toggle('d-none', n === 0);
      $('#selectedCount').textContent = n;
      $('#selectedOnly').checked = n > 0;
      try {
        const c = await api(`${base}/credits`);
        $('#creditsInfo').innerHTML = `Your balance: <strong>${c.smsCredits}</strong> SMS credits · <strong>${c.whatsappCredits}</strong> WhatsApp credits. One credit is used per message delivered.`;
      } catch (_) {
        $('#creditsInfo').textContent = '';
      }
    });
    sendForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = $('#sendError');
      showError(err, '');
      const fd = new FormData(sendForm);
      const payload = { channel: fd.get('channel'), scope: fd.get('scope') };
      if ($('#selectedOnly').checked && state.selected.size) payload.guestIds = Array.from(state.selected);
      setBusy(sendForm, true);
      try {
        const r = await api(`${base}/send`, { method: 'POST', body: payload });
        toast(r.message, r.queued ? 'success' : 'info');
        bootstrap.Modal.getInstance(sendModalEl).hide();
        refresh();
      } catch (e) {
        showError(err, e.message);
      } finally {
        setBusy(sendForm, false);
      }
    });

    /* ---- thank attendees ---- */
    const thankYouForm = $('#thankYouForm');
    const thankYouModalEl = $('#thankYouModal');
    if (thankYouForm.dataset.whatsbox === 'true') {
      const updateThankYouChannels = () => {
        const channel = thankYouForm.elements.channel.value;
        const usesWhatsApp = channel !== 'SMS';
        const usesSms = channel !== 'WHATSAPP';
        $('#thankYouWhatsBoxNotice').classList.toggle('d-none', !usesWhatsApp);
        $('#thankYouCustomMessage').classList.toggle('d-none', !usesSms);
        $('#thankYouMessage').disabled = !usesSms;
        $('#thankYouMessage').required = usesSms;
      };
      thankYouForm.addEventListener('change', updateThankYouChannels);
      updateThankYouChannels();
    }
    thankYouModalEl.addEventListener('show.bs.modal', async () => {
      showError($('#thankYouError'), '');
      try {
        const c = await api(`${base}/credits`);
        $('#thankYouCreditsInfo').innerHTML = `Your balance: <strong>${c.smsCredits}</strong> SMS credits · <strong>${c.whatsappCredits}</strong> WhatsApp credits. One credit is used per message delivered.`;
      } catch (_) {
        $('#thankYouCreditsInfo').textContent = '';
      }
    });
    thankYouForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = $('#thankYouError');
      showError(err, '');
      if (!thankYouForm.checkValidity()) {
        thankYouForm.reportValidity();
        return;
      }
      const fd = new FormData(thankYouForm);
      const channel = fd.get('channel');
      const channelLabel = channel === 'BOTH' ? 'SMS and WhatsApp' : channel;
      const attendeeCount = Number($('#thankYouAttendeeCount').textContent);
      if (!window.confirm(`Send this thank-you message through ${channelLabel} to ${attendeeCount} checked-in guest${attendeeCount === 1 ? '' : 's'}?`)) return;
      setBusy(thankYouForm, true);
      try {
        const r = await api(`${base}/thank-you`, { method: 'POST', body: { channel, message: fd.get('message') } });
        toast(r.message, r.queued ? 'success' : 'info');
        bootstrap.Modal.getInstance(thankYouModalEl).hide();
        refresh();
      } catch (e) {
        showError(err, e.message);
      } finally {
        setBusy(thankYouForm, false);
      }
    });

    /* ---- edit and delete event ---- */
    const editEventForm = $('#editEventForm');
    const editDressCodeToggle = $('#editDressCodeEnabled');
    let studioBackgroundObjectUrl = null;
    let studioLogoObjectUrl = null;
    const studioPreviewImage = $('#studioPreviewImage');
    const studioPreviewLogo = $('#studioPreviewLogo');
    const storedLogoUrl = studioPreviewLogo.getAttribute('src');
    const updateStudioPreview = () => {
      const read = (name) => String(editEventForm.elements[name]?.value || '').trim();
      const eventName = read('eventName');
      const brideName = read('brideName');
      const groomName = read('groomName');
      const hostFamily = read('hostFamily');
      const graduateName = read('graduateName');
      const graduationYear = read('graduationYear');
      const graduationMessage = read('graduationMessage');
      const graduationClosing = read('graduationClosing');
      const reception = read('receptionDetails');
      const rsvp = read('rsvpDetails');
      const venue = read('venue');
      const venueAddress = read('venueAddress');
      const cardLanguage = read('cardLanguage');
      const familyDescription = read(cardLanguage === 'sw' ? 'familyDescriptionSw' : 'familyDescriptionEn');
      const dateValue = read('eventDate');
      const date = dateValue ? new Date(dateValue) : null;
      const categoryLabels = {
        birthday: ['Birthday', 'Siku ya kuzaliwa'],
        wedding: ['Wedding', 'Harusi'],
        anniversary: ['Anniversary', 'Kumbukizi'],
        engagement: ['Engagement', 'Uchumba'],
        'baby-shower': ['Baby shower', 'Baby shower'],
        'bridal-shower': ['Bridal shower', 'Kitchen party'],
        'retirement-farewell': ['Retirement & farewell', 'Kustaafu & kuaga'],
        graduation: ['Graduation', 'Mahafali'],
        'send-off': ['Send-off', 'Send-off'],
        confirmation: ['Confirmation', 'Kipaimara'],
        movie: ['Movie screening', 'Filamu'],
        'sports-marathon': ['Sports & marathon', 'Michezo na Marathoni'],
        'comedy-show': ['Comedy show', 'Vichekesho'],
        'music-concert': ['Music concert', 'Tamasha la muziki'],
      };
      const categoryLabel = categoryLabels[$('#studioCard').dataset.category] || ['Event', 'Tukio'];
      $('#studioCategory').textContent = `${categoryLabel[cardLanguage === 'sw' ? 1 : 0]} ${cardLanguage === 'sw' ? ' · Mwaliko' : 'Invitation'}`;
      $('#studioPreviewEvent').textContent = eventName || 'Your celebration';
      $('#studioPreviewGraduate').textContent = graduateName;
      $('#studioPreviewGraduate').classList.toggle('d-none', !graduateName);
      $('#studioPreviewYear').textContent = graduationYear;
      $('#studioPreviewYear').classList.toggle('d-none', !graduationYear);
      $('#studioPreviewGraduationMessage').textContent = graduationMessage;
      $('#studioPreviewGraduationMessage').classList.toggle('d-none', !graduationMessage);
      $('#studioPreviewGraduationClosing').textContent = graduationClosing;
      $('#studioPreviewGraduationClosing').classList.toggle('d-none', !graduationClosing);
      $('#studioPreviewCouple').textContent = brideName && groomName ? `${brideName} & ${groomName}` : '';
      $('#studioPreviewCouple').classList.toggle('d-none', !(brideName && groomName));
      const isEngagement = $('#studioCard').dataset.category === 'engagement';
      $('#studioPreviewQuotation').textContent = isEngagement ? hostFamily : '';
      $('#studioPreviewQuotation').classList.toggle('d-none', !isEngagement || !hostFamily);
      const invitationWording = isEngagement ? familyDescription : hostFamily || familyDescription;
      $('#studioPreviewFamily').textContent = invitationWording;
      $('#studioPreviewFamily').classList.toggle('d-none', !invitationWording);
      $('#studioPreviewReception').textContent = reception;
      $('#studioPreviewReception').classList.toggle('d-none', !reception);
      $('#studioPreviewVenue').textContent = venue || 'Your venue';
      $('#studioPreviewVenueAddress').textContent = venueAddress;
      $('#studioPreviewVenueAddress').classList.toggle('d-none', !venueAddress);
      $('#studioPreviewRsvp').textContent = rsvp;
      $('#studioPreviewRsvp').classList.toggle('d-none', !rsvp);
      $('#studioPreviewDate').textContent = date && !Number.isNaN(date.getTime())
        ? date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
        : 'Date and time';
      const accent = read('accentColor') || '#375534';
      $('#studioCard').style.setProperty('--studio-accent', accent);
      editEventForm.querySelectorAll('.template-option img').forEach((image) => {
        const previewUrl = new URL(image.dataset.previewUrl || image.src, window.location.origin);
        if (previewUrl.pathname.startsWith('/template-preview/')) previewUrl.searchParams.set('color', accent);
        image.src = previewUrl.toString();
      });
      const alignment = read('textAlignment') || 'center';
      const scale = Number(read('textScale')) || 100;
      const position = Number(read('textPosition')) || 0;
      const spacing = Number(read('letterSpacing')) || 0;
      const copy = $('.studio-card-copy');
      copy.style.textAlign = alignment;
      copy.style.transform = `translateY(${position / 8}px)`;
      copy.style.letterSpacing = `${spacing / 100}em`;
      copy.style.setProperty('--studio-scale', String(scale / 100));
      const typeface = read('typeface');
      copy.style.fontFamily = typeface === 'modern' ? 'Arial, sans-serif' : typeface === 'classic' ? "'Times New Roman', Georgia, serif" : 'Georgia, serif';
      const typographyFont = (key) => ({
        editorial: 'Georgia, serif',
        modern: 'Arial, sans-serif',
        classic: "'Times New Roman', Georgia, serif",
        script: "'Allura', cursive",
      }[read(`${key}Font`)] || 'Georgia, serif');
      const applyTypography = (selector, key) => {
        const element = $(selector);
        const weight = read(`${key}Weight`);
        const format = read(`${key}Format`);
        const size = Number(read(`${key}Size`));
        if (!element || !size) return;
        element.style.fontFamily = typographyFont(key);
        element.style.fontSize = `${size * ($('#studioCard').clientWidth / 1080)}px`;
        element.style.fontWeight = weight.includes('bold') ? '700' : '400';
        element.style.fontStyle = weight.includes('italic') ? 'italic' : 'normal';
        element.style.textTransform = format === 'uppercase' ? 'uppercase' : format === 'title-case' ? 'capitalize' : 'none';
      };
      applyTypography('#studioCategory', 'title');
      applyTypography('#studioPreviewEvent', 'eventName');
      applyTypography('#studioPreviewCouple', 'eventName');
      applyTypography('#studioPreviewGraduate', 'eventName');
      applyTypography('#studioPreviewYear', 'title');
      applyTypography('#studioPreviewGraduationMessage', 'details');
      applyTypography('#studioPreviewGraduationClosing', 'details');
      ['#studioPreviewQuotation', '#studioPreviewFamily', '#studioPreviewReception', '#studioPreviewGuest', '#studioPreviewDate', '#studioPreviewVenue', '#studioPreviewVenueAddress', '#studioPreviewRsvp'].forEach((selector) => {
        applyTypography(selector, 'details');
      });
      const logoUrl = studioLogoObjectUrl || (storedLogoUrl && !$('#removePersonalLogo')?.checked ? storedLogoUrl : null);
      studioPreviewLogo.classList.toggle('d-none', !logoUrl);
      if (logoUrl) studioPreviewLogo.src = logoUrl;
      $('#editTextScaleValue').textContent = `${scale}%`;
      $('#editTextPositionValue').textContent = String(position);
      $('#editLetterSpacingValue').textContent = String(spacing);
      const selectedTemplate = editEventForm.querySelector('input[name="templateId"]:checked');
      const selectedImageTemplate = selectedTemplate?.dataset.imageTemplate === 'true';
      $('#studioCard').classList.toggle('studio-card-image-template', selectedImageTemplate && !studioBackgroundObjectUrl);
      const paletteInput = $('#editAccentColor');
      if (paletteInput) paletteInput.disabled = selectedImageTemplate;
      editEventForm.querySelectorAll('.studio-palette').forEach((button) => { button.disabled = selectedImageTemplate; });
      if (studioBackgroundObjectUrl) {
        studioPreviewImage.src = studioBackgroundObjectUrl;
      } else if (selectedTemplate && selectedTemplate.value !== 'custom') {
        const templateImage = selectedTemplate.nextElementSibling?.querySelector('img');
        if (templateImage) {
          const previewUrl = new URL(templateImage.src, window.location.origin);
          if (isEngagement && previewUrl.pathname.startsWith('/template-preview/')) previewUrl.searchParams.set('background', '1');
          studioPreviewImage.src = previewUrl.toString();
        }
      }
    };
    editEventForm.addEventListener('input', updateStudioPreview);
    editEventForm.addEventListener('change', updateStudioPreview);
    $$('[data-typography-control]', editEventForm).forEach((control) => {
      control.addEventListener('input', () => {
        const sizeLabel = control.closest('.typography-control-card')?.querySelector('.typography-size-value');
        if (sizeLabel && control.name.endsWith('Size')) sizeLabel.textContent = `${control.value}px`;
      });
    });
    editEventForm.querySelectorAll('.template-option img').forEach((image) => {
      image.dataset.previewUrl = image.src;
    });
    $('#editCustomBackground').addEventListener('change', (event) => {
      if (studioBackgroundObjectUrl) URL.revokeObjectURL(studioBackgroundObjectUrl);
      const file = event.target.files[0];
      studioBackgroundObjectUrl = file ? URL.createObjectURL(file) : null;
      updateStudioPreview();
    });
    $('#editPersonalLogo').addEventListener('change', (event) => {
      if (studioLogoObjectUrl) URL.revokeObjectURL(studioLogoObjectUrl);
      const file = event.target.files[0];
      studioLogoObjectUrl = file ? URL.createObjectURL(file) : null;
      studioPreviewLogo.classList.toggle('d-none', !studioLogoObjectUrl);
      if (studioLogoObjectUrl) studioPreviewLogo.src = studioLogoObjectUrl;
    });
    $$('.studio-palette').forEach((button) => {
      button.addEventListener('click', () => {
        $('#editAccentColor').value = button.dataset.color;
        updateStudioPreview();
      });
    });
    updateStudioPreview();
    if (editDressCodeToggle) {
      editDressCodeToggle.addEventListener('change', () =>
        $('#editDressCodeFields').classList.toggle('d-none', !editDressCodeToggle.checked)
      );
    }
    editEventForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const error = $('#editEventError');
      showError(error, '');
      if (!editEventForm.checkValidity()) {
        editEventForm.reportValidity();
        return;
      }
      const formData = new FormData(editEventForm);
      setBusy(editEventForm, true);
      try {
        const result = await api(base, {
          method: 'PATCH',
          form: formData,
        });

        toast(result.message);
        window.location.reload();
      } catch (e) {
        showError(error, e.message);
        setBusy(editEventForm, false);
      }
    });

    const deleteEventButton = $('#btnDeleteEvent');
    if (deleteEventButton) {
      deleteEventButton.addEventListener('click', async () => {
        if (!window.confirm('Delete this event, all guest records, delivery history and generated cards? This cannot be undone.')) return;
        deleteEventButton.disabled = true;
        try {
          const result = await api(base, { method: 'DELETE' });
          window.location.href = result.redirect;
        } catch (e) {
          deleteEventButton.disabled = false;
          toast(e.message, 'danger');
        }
      });
    }

    /* ---- card colour (re-creates every card) ---- */
    const colourBar = $('#colourBar');
    if (colourBar) {
      const input = $('#eventColor');
      const apply = $('#btnApplyColor');
      let current = root.dataset.accent || input.value;
      const mark = () => {
        $$('.swatch', colourBar).forEach((sw) => sw.classList.toggle('selected', sw.dataset.color.toLowerCase() === input.value.toLowerCase()));
        apply.disabled = input.value.toLowerCase() === current.toLowerCase();
      };
      $$('.swatch', colourBar).forEach((sw) =>
        sw.addEventListener('click', () => {
          input.value = sw.dataset.color;
          mark();
        })
      );
      input.addEventListener('input', mark);
      apply.addEventListener('click', async () => {
        if (!window.confirm('Re-create every guest card in this colour? Cards you already sent will not change on guests\' phones.')) return;
        apply.disabled = true;
        try {
          const r = await api(`${base}/appearance`, { method: 'PATCH', body: { accentColor: input.value } });
          current = input.value;
          toast(r.message);
          refresh();
        } catch (e) {
          toast(e.message, 'danger');
        }
        mark();
      });
      mark();
    }

    refresh();
  }

  /* ------------------------------------------------------------------ */
  /* SCANNER                                                             */
  /* ------------------------------------------------------------------ */
  function initScanner() {
    const root = $('#scannerPage');
    const eventId = Number(root.dataset.eventId);
    const overlay = $('#resultOverlay');
    const hint = $('#scannerHint');

    let scanner = null;
    let cameras = [];
    let cameraIdx = 0;
    let busy = false;
    let dismissTimer = null;
    let lastToken = { value: '', at: 0 };
    let lastScanned = null;
    let audioCtx = null;

    function beep(ok) {
      try {
        audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.value = ok ? 880 : 220;
        g.gain.value = 0.15;
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start();
        o.stop(audioCtx.currentTime + (ok ? 0.15 : 0.45));
      } catch (_) {
        /* audio is optional */
      }
      if (navigator.vibrate) navigator.vibrate(ok ? 80 : [120, 80, 120]);
    }

    async function refreshCounts() {
      try {
        const { stats } = await api(`/api/events/${eventId}/stats`);
        $('#cntAttended').textContent = stats.attended;
        $('#cntTotal').textContent = stats.total;
      } catch (_) {
        /* ignore */
      }
    }

    function show(result) {
      const view = {
        VALID: { cls: 'ok', icon: 'bi-check-circle-fill', title: 'VALID — ADMIT', ms: 3000 },
        ALREADY_SCANNED: { cls: 'warn', icon: 'bi-exclamation-triangle-fill', title: 'ALREADY SCANNED', ms: 0 },
        INVALID: { cls: 'bad', icon: 'bi-x-octagon-fill', title: 'INVALID TICKET', ms: 0 },
        ERROR: { cls: 'bad', icon: 'bi-wifi-off', title: 'COULD NOT CHECK', ms: 0 },
      }[result.result] || { cls: 'bad', icon: 'bi-x-octagon-fill', title: 'ERROR', ms: 0 };

      overlay.className = `result-overlay ${view.cls}`;
      $('#resultIcon').className = `bi ${view.icon}`;
      $('#resultTitle').textContent = view.title;

      const guestEl = $('#resultGuest');
      const metaEl = $('#resultMeta');
      guestEl.textContent = result.guest ? result.guest.guestName : '';
      let meta = '';
      if (result.guest) {
        meta += `<span class="result-badge">${esc(result.guest.cardType)} · admits ${result.guest.admits}</span>`;
      }
      if (result.result === 'ALREADY_SCANNED') {
        meta += `<div class="mt-3 fs-5">First scanned at<br><strong>${esc(result.checkedInAtText)}</strong></div>`;
      } else if (result.result === 'VALID') {
        meta += `<div class="mt-2">Checked in at ${esc(result.checkedInAtText)}</div>`;
      } else {
        meta += `<div>${esc(result.message || '')}</div>`;
      }
      metaEl.innerHTML = meta;

      $('#btnUndo').classList.toggle('d-none', result.result !== 'VALID');
      overlay.classList.remove('d-none');
      beep(result.result === 'VALID');

      clearTimeout(dismissTimer);
      if (view.ms) dismissTimer = setTimeout(dismiss, view.ms);
    }

    function dismiss() {
      clearTimeout(dismissTimer);
      overlay.classList.add('d-none');
      busy = false;
      try {
        if (scanner && scanner.getState && scanner.getState() === 3) scanner.resume(); // 3 = PAUSED
      } catch (_) {
        /* ignore */
      }
    }

    async function verify(raw) {
      busy = true;
      try {
        if (scanner && scanner.getState && scanner.getState() === 2) scanner.pause(true); // 2 = SCANNING
      } catch (_) {
        /* ignore */
      }
      try {
        const res = await api('/api/checkin/verify', { method: 'POST', body: { token: raw, eventId } });
        lastScanned = res.result === 'VALID' ? raw : null;
        show(res);
        refreshCounts();
      } catch (e) {
        show({ result: 'ERROR', message: e.message });
      }
    }

    function onScan(text) {
      if (busy) return;
      const now = Date.now();
      if (text === lastToken.value && now - lastToken.at < 4000) return; // same card still in view
      lastToken = { value: text, at: now };
      verify(text);
    }

    async function startCamera() {
      try {
        if (!scanner) scanner = new Html5Qrcode('reader', { verbose: false });
        const config = {
          fps: 10,
          qrbox: (w, h) => {
            const s = Math.floor(Math.min(w, h) * 0.72);
            return { width: s, height: s };
          },
          aspectRatio: 1,
        };
        const source = cameras.length ? { deviceId: { exact: cameras[cameraIdx].id } } : { facingMode: 'environment' };
        await scanner.start(source, config, onScan, () => {});
        hint.textContent = "Point the camera at a guest's QR code";
      } catch (e) {
        hint.innerHTML =
          'Camera unavailable. Allow camera access in your browser (the page must be opened over <strong>https</strong>), or use “Enter code”.';
        $('#manualBox').classList.remove('d-none');
      }
    }

    async function flipCamera() {
      try {
        if (!cameras.length) cameras = await Html5Qrcode.getCameras();
        if (cameras.length < 2) return toast('Only one camera found.', 'info');
        if (scanner && scanner.isScanning) await scanner.stop();
        cameraIdx = (cameraIdx + 1) % cameras.length;
        await startCamera();
      } catch (e) {
        toast('Could not switch camera.', 'danger');
      }
    }

    $('#btnNext').addEventListener('click', dismiss);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) dismiss();
    });
    $('#btnFlip').addEventListener('click', flipCamera);
    $('#btnManual').addEventListener('click', () => {
      $('#manualBox').classList.toggle('d-none');
      $('#manualToken').focus();
    });
    $('#manualForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = $('#manualToken').value.trim();
      if (!v) return;
      $('#manualToken').value = '';
      verify(v);
    });
    $('#btnUndo').addEventListener('click', async () => {
      if (!lastScanned) return;
      try {
        await api('/api/checkin/undo', { method: 'POST', body: { token: lastScanned, eventId } });
        toast('Check-in undone.', 'warning');
        lastScanned = null;
        lastToken = { value: '', at: 0 };
        refreshCounts();
        dismiss();
      } catch (e) {
        toast(e.message, 'danger');
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refreshCounts();
    });

    refreshCounts();
    setInterval(refreshCounts, 15000);
    if (window.Html5Qrcode) {
      startCamera();
    } else {
      hint.textContent = 'Scanner library failed to load — use “Enter code” or check your connection.';
      $('#manualBox').classList.remove('d-none');
    }
  }

  /* ------------------------------------------------------------------ */
  document.addEventListener('DOMContentLoaded', () => {
    const lockCountdown = $('#loginLockCountdown');
    if (lockCountdown) {
      const deadline = performance.now() + Number(lockCountdown.dataset.lockSeconds) * 1000;
      const submit = $('#loginForm button[type="submit"]');
      const updateCountdown = () => {
        const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
        submit.disabled = remaining > 0;
        lockCountdown.textContent = remaining
          ? `Retry in ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}.`
          : 'You can try signing in again.';
        if (!remaining) clearInterval(timer);
      };
      const timer = setInterval(updateCountdown, 1000);
      updateCountdown();
    }
    $$('input[type="file"][accept="image/jpeg,image/png,image/webp"]').forEach((input) => {
      input.addEventListener('change', () => {
        const tooLarge = Array.from(input.files).some((file) => file.size > 1024 * 1024);
        input.setCustomValidity(tooLarge ? 'Images must be 1 MB or smaller.' : '');
        if (tooLarge) input.reportValidity();
      });
      input.form?.addEventListener('reset', () => input.setCustomValidity(''));
    });
    initTicketDesignPickers();
    $$('[data-password-toggle]').forEach((toggle) => {
      toggle.addEventListener('click', () => {
        const input = toggle.parentElement.querySelector('input');
        if (!input) return;
        const visible = input.type === 'password';
        input.type = visible ? 'text' : 'password';
        toggle.setAttribute('aria-pressed', String(visible));
        toggle.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
        const icon = $('i', toggle);
        if (icon) icon.className = `bi ${visible ? 'bi-eye-slash' : 'bi-eye'}`;
      });
    });

    const revealItems = $$('[data-reveal]');
    if (revealItems.length && 'IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const revealObserver = new IntersectionObserver(
        (entries, observer) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          });
        },
        { threshold: 0.12, rootMargin: '0px 0px -35px 0px' }
      );
      document.body.classList.add('reveal-ready');
      revealItems.forEach((item) => revealObserver.observe(item));
    }

    const menus = $$('.nav-more, .mobile-nav, .whatsapp-contact');
    document.addEventListener('click', (event) => {
      const link = event.target.closest('.nav-dropdown a, .whatsapp-contact-panel a');
      menus.forEach((menu) => {
        if (!menu.contains(event.target) || (link && menu.contains(link))) menu.open = false;
      });
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      menus.forEach((menu) => {
        if (menu.open) {
          menu.open = false;
          $('summary', menu).focus();
        }
      });
    });
    const nav = $('#siteNav');
    if (nav) {
      const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 8);
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
    }
    if ($('#eventModal')) initDashboard();
    if ($('#eventPage')) initEventPage();
    if ($('.public-booking-page')) initPublicBookingPage();
    if ($('#scannerPage')) initScanner();
    initPackageStore();
    initAdminPackageGrants();
    initContactForm();
  });
})();
