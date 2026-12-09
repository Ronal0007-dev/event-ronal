(function () {
  'use strict';
  const modal = document.getElementById('canvasEditorModal');
  if (!modal) return;
  const $ = (id) => document.getElementById(id);
  const eventId = document.getElementById('eventPage').dataset.eventId;
  const apiUrl = `/api/events/${encodeURIComponent(eventId)}/canvas-design`;
  const D = window.CardDesign;
  const sheet = $('canvasSheet');
  const error = $('canvasError');
  const ns = 'http://www.w3.org/2000/svg';
  let design, eventValues = {}, selected, zoom = .42, history = [], redo = [], dirty = false, dragging = null, guides = [];

  function showError(message) {
    error.textContent = message;
    error.classList.toggle('d-none', !message);
  }
  function snapshot() {
    history.push(JSON.stringify(design));
    if (history.length > 60) history.shift();
    redo = [];
    dirty = true;
  }
  function selectedElement() { return design.elements.find((element) => element.id === selected); }
  function fit() {
    const dims = D.size(design);
    zoom = Math.max(.18, Math.min(1, ($('canvasWorkspace').clientWidth - 60) / dims.width, ($('canvasWorkspace').clientHeight - 60) / dims.height));
    render();
  }
  function render() {
    if (!design) return;
    const dims = D.size(design);
    sheet.style.width = `${dims.width * zoom}px`;
    $('canvasZoomLabel').textContent = `${Math.round(zoom * 100)}%`;
    $('canvasOrientation').value = design.orientation;
    $('canvasBackground').value = design.background;
    const values = {};
    for (const e of design.elements) {
      if (e.binding === 'eventDate' && e.text) {
        const date = new Date(`${e.text}:00+03:00`);
        values.eventDate = Number.isNaN(date.getTime()) ? e.text : `${new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Africa/Dar_es_Salaam', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
        }).format(date)}, ${new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Africa/Dar_es_Salaam', hour: '2-digit', minute: '2-digit', hour12: false,
        }).format(date)}`;
      }
    }
    sheet.innerHTML = D.svg(design, values, true);
    const svg = sheet.querySelector('svg');
    for (const e of design.elements) {
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', e.x);
      rect.setAttribute('y', e.y);
      rect.setAttribute('width', e.width);
      rect.setAttribute('height', e.height);
      rect.setAttribute('transform', `rotate(${e.rotation} ${e.x + e.width / 2} ${e.y + e.height / 2})`);
      rect.setAttribute('fill', 'transparent');
      rect.setAttribute('stroke', e.id === selected ? '#0e7057' : 'transparent');
      rect.setAttribute('stroke-width', '3');
      rect.style.cursor = 'move';
      rect.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        selected = e.id;
        snapshot();
        dragging = { id: e.id, startX: ev.clientX, startY: ev.clientY, x: e.x, y: e.y };
        render();
      });
      svg.appendChild(rect);
    }
    guides.forEach((g) => {
      const line = document.createElementNS(ns, 'line');
      for (const [key, val] of Object.entries(g)) line.setAttribute(key, val);
      line.setAttribute('stroke', '#0e7057');
      line.setAttribute('stroke-width', '2');
      line.setAttribute('stroke-dasharray', '9 6');
      svg.appendChild(line);
    });
    const layers = $('canvasLayers');
    layers.replaceChildren();
    [...design.elements].reverse().forEach((e) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn btn-sm ${e.id === selected ? 'active btn-outline-secondary' : 'btn-light'}`;
      button.textContent = e.type === 'text' ? (e.binding || e.text || 'Text').slice(0, 32) : D.assets[e.asset][0];
      button.addEventListener('click', () => { selected = e.id; render(); });
      layers.appendChild(button);
    });
    const e = selectedElement();
    $('canvasEmpty').classList.toggle('d-none', Boolean(e));
    $('canvasProperties').classList.toggle('d-none', !e);
    if (!e) return;
    const isText = e.type === 'text';
    const isDate = e.binding === 'eventDate';
    $('canvasText').classList.toggle('d-none', !isText || isDate);
    $('canvasDate').classList.toggle('d-none', !isDate);
    if (document.activeElement !== $('canvasText')) $('canvasText').value = isText ? e.text : '';
    if (document.activeElement !== $('canvasDate')) $('canvasDate').value = isDate ? e.text : '';
    document.querySelector('.canvas-text-properties').classList.toggle('d-none', !isText);
    if (isText) {
      $('canvasFont').value = e.font; $('canvasFontSize').value = e.size;
      $('canvasAlignment').value = e.align; $('canvasBold').checked = e.weight === 'bold';
      $('canvasItalic').checked = e.italic;
      $('canvasLetterSpacing').value = e.letterSpacing || 0;
      $('canvasLineHeight').value = e.lineHeight || 1.2;
    }
    $('canvasColor').value = e.color;
    $('canvasWidth').value = Math.round(e.width); $('canvasHeight').value = Math.round(e.height);
    $('canvasRotation').value = e.rotation; $('canvasOpacity').value = Math.round(e.opacity * 100);
  }

  function addElement(element) {
    if (design.elements.length >= 100) return showError('A card can contain up to 100 elements.');
    snapshot();
    element.id = `element_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    design.elements.push(element);
    selected = element.id;
    showError('');
    render();
  }
  const common = () => ({ x: 300, y: 300, width: 480, height: 100, rotation: 0, opacity: 1, color: '#762e42' });
  $('canvasAddText').addEventListener('click', () => addElement({ ...common(), type: 'text', text: 'Your message', font: 'serif', size: 36, align: 'center', weight: 'normal', italic: false }));
  $('canvasAddField').addEventListener('click', () => {
    const binding = $('canvasField').value;
    if (design.elements.some((e) => e.binding === binding)) return showError('That event detail is already on the card.');
    addElement({ ...common(), type: 'text', binding, text: eventValues[binding] || '', font: 'serif', size: 36, align: 'center', weight: 'normal', italic: false });
  });
  for (const [key, [label, group]] of Object.entries(D.assets)) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'btn btn-light btn-sm'; button.textContent = `${group} · ${label}`;
    const colors = {
      whiteRoses: '#e7d8c8', ivoryBouquet: '#e7d8c8', lily: '#e7d8c8',
      nurseryLine: '#b49770', onesie: '#d7e1df', babyBib: '#d5e0df', rainbow: '#c6d0c3',
      teddy: '#dfc5ae', babyFeet: '#ac805e', maternalProfile: '#e8dfd3',
      paperPanel: '#f5eadc', lineFrame: '#b99b71', ivoryArch: '#f7eee3',
      satinBow: '#6e1d30', ribbonTail: '#6e1d30', envelopeSide: '#6e1d30', velvetBlossom: '#6e1d30',
      watercolorCorner: '#f2d5e0', bridalSprig: '#9eafad', bridalPearl: '#f4e9dc', bridalFigure: '#b6cadd',
      confirmationCross: '#9b6c24', confirmationDove: '#fffefa', confirmationRays: '#bf9550', rosary: '#8194a1', cornerSash: '#9a2535',
      retirementFoliage: '#90b4a1',
      detailCalendar: '#762e42', detailClock: '#762e42', detailVenue: '#762e42', detailRule: '#762e42',
    };
    button.addEventListener('click', () => addElement({ ...common(), color: colors[key] || '#762e42', width: 180, height: 180, type: 'asset', asset: key }));
    $('canvasAssets').appendChild(button);
  }
  for (const [key, [label]] of Object.entries(D.backgrounds)) {
    const option = document.createElement('option'); option.value = key; option.textContent = label;
    $('canvasBackground').appendChild(option);
  }
  $('canvasBackground').addEventListener('change', (ev) => { snapshot(); design.background = ev.target.value; render(); });
  $('canvasOrientation').addEventListener('change', (ev) => {
    snapshot();
    const old = D.size(design);
    design.orientation = ev.target.value;
    const next = D.size(design);
    const scale = next.height / old.height;
    const offset = (next.width - old.width * scale) / 2;
    design.elements.forEach((e) => {
      e.x = offset + e.x * scale;
      e.y *= scale;
      e.width = Math.max(20, e.width * scale);
      e.height = Math.max(20, e.height * scale);
      if (e.type === 'text') e.size = Math.max(12, Math.min(180, e.size * scale));
    });
    fit();
  });
  function control(id, apply, eventName = 'change') {
    $(id).addEventListener(eventName, (ev) => {
      const e = selectedElement(); if (!e) return;
      snapshot(); apply(e, ev.target); render();
    });
  }
  control('canvasText', (e, input) => { e.text = input.value; }, 'input');
  control('canvasDate', (e, input) => {
    design.elements.filter((item) => item.binding === 'eventDate').forEach((item) => { item.text = input.value; });
  }, 'input');
  control('canvasFont', (e, input) => { e.font = input.value; });
  control('canvasFontSize', (e, input) => { e.size = Math.min(180, Math.max(12, Number(input.value) || 12)); });
  control('canvasAlignment', (e, input) => { e.align = input.value; });
  control('canvasBold', (e, input) => { e.weight = input.checked ? 'bold' : 'normal'; });
  control('canvasItalic', (e, input) => { e.italic = input.checked; });
  control('canvasLetterSpacing', (e, input) => { e.letterSpacing = Math.min(12, Math.max(0, Number(input.value) || 0)); });
  control('canvasLineHeight', (e, input) => { e.lineHeight = Math.min(2, Math.max(1, Number(input.value) || 1)); });
  control('canvasColor', (e, input) => { e.color = input.value; });
  for (const [id, key, min, max] of [['canvasWidth', 'width', 20, 2000], ['canvasHeight', 'height', 20, 2000], ['canvasRotation', 'rotation', -360, 360]]) {
    control(id, (e, input) => { e[key] = Math.min(max, Math.max(min, Number(input.value) || 0)); });
  }
  control('canvasOpacity', (e, input) => { e.opacity = Math.min(100, Math.max(0, Number(input.value) || 0)) / 100; });
  $('canvasDuplicate').addEventListener('click', () => {
    const e = selectedElement(); if (!e) return;
    const copy = { ...e, x: e.x + 30, y: e.y + 30 };
    delete copy.binding;
    addElement(copy);
  });
  $('canvasDelete').addEventListener('click', () => {
    if (!selectedElement()) return;
    snapshot(); design.elements = design.elements.filter((e) => e.id !== selected); selected = null; render();
  });
  function moveLayer(delta) {
    const index = design.elements.findIndex((e) => e.id === selected);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= design.elements.length) return;
    snapshot();
    [design.elements[index], design.elements[target]] = [design.elements[target], design.elements[index]];
    render();
  }
  $('canvasUp').addEventListener('click', () => moveLayer(1));
  $('canvasDown').addEventListener('click', () => moveLayer(-1));
  $('canvasUndo').addEventListener('click', () => {
    if (!history.length) return;
    redo.push(JSON.stringify(design)); design = JSON.parse(history.pop()); selected = null; dirty = true; render();
  });
  $('canvasRedo').addEventListener('click', () => {
    if (!redo.length) return;
    history.push(JSON.stringify(design)); design = JSON.parse(redo.pop()); selected = null; dirty = true; render();
  });
  $('canvasZoomIn').addEventListener('click', () => { zoom = Math.min(1.5, zoom + .1); render(); });
  $('canvasZoomOut').addEventListener('click', () => { zoom = Math.max(.18, zoom - .1); render(); });
  $('canvasFit').addEventListener('click', fit);
  document.addEventListener('pointermove', (ev) => {
    if (!dragging || !design) return;
    const e = design.elements.find((item) => item.id === dragging.id); if (!e) return;
    const dims = D.size(design);
    e.x = Math.max(-1500, Math.min(3000, dragging.x + (ev.clientX - dragging.startX) / zoom));
    e.y = Math.max(-1500, Math.min(3000, dragging.y + (ev.clientY - dragging.startY) / zoom));
    guides = [];
    if (Math.abs(e.x + e.width / 2 - dims.width / 2) < 12) {
      e.x = (dims.width - e.width) / 2; guides.push({ x1: dims.width / 2, x2: dims.width / 2, y1: 0, y2: dims.height });
    }
    if (Math.abs(e.y + e.height / 2 - dims.height / 2) < 12) {
      e.y = (dims.height - e.height) / 2; guides.push({ x1: 0, x2: dims.width, y1: dims.height / 2, y2: dims.height / 2 });
    }
    render();
  });
  document.addEventListener('pointerup', () => { if (dragging) { dragging = null; guides = []; render(); } });
  modal.addEventListener('show.bs.modal', async () => {
    showError('');
    design = null;
    sheet.replaceChildren();
    $('canvasLayers').replaceChildren();
    $('canvasSave').disabled = true;
    $('canvasRestore').disabled = true;
    try {
      const response = await fetch(apiUrl, { headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Unable to load the design.');
      if (!D.validate(data.design)) throw new Error('The saved design is invalid.');
      design = data.design; eventValues = data.values; selected = null; history = []; redo = []; dirty = false;
      $('canvasSave').disabled = false;
      $('canvasRestore').disabled = false;
      requestAnimationFrame(fit);
    } catch (err) { showError(err.message); }
  });
  modal.addEventListener('shown.bs.modal', () => { if (design) fit(); });
  modal.addEventListener('hide.bs.modal', (ev) => {
    if (dirty && !window.confirm('Discard unsaved card changes?')) ev.preventDefault();
  });
  $('canvasSave').addEventListener('click', async () => {
    if (!design || !D.validate(design)) return showError('The card contains invalid elements.');
    const button = $('canvasSave'); button.disabled = true; showError('');
    try {
      const response = await fetch(apiUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ design }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Unable to save the design.');
      dirty = false;
      window.location.reload();
    } catch (err) { showError(err.message); }
    finally { button.disabled = false; }
  });
  $('canvasRestore').addEventListener('click', async () => {
    if (!window.confirm('Restore the original template and remove this saved canvas design?')) return;
    const button = $('canvasRestore'); button.disabled = true; showError('');
    try {
      const response = await fetch(apiUrl, { method: 'DELETE', headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Unable to restore the template.');
      dirty = false;
      window.location.reload();
    } catch (err) { showError(err.message); }
    finally { button.disabled = false; }
  });
}());
