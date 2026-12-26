// The "Check this report" / "Check this plan" panel, its count in the sidebar,
// and the "Before you print" dialog. Attached as window.CheckPanel.
//
// The rules are not here: report-check.js and plan-check.js make the findings,
// and each page passes them in. create() is for the document's own page, which
// has #checkScope and #checkBody in its panel and #checkCount in its sidebar;
// dialog() is for any other page with a button that prints the document.
(function() {
  // Exists once per realm: the id keeps the SPA router from swapping it out.
  var STYLE_ID = 'check-panel-style';
  var CSS =
    '.check-count { background: #8b1a1a; color: white; border-radius: 10px; padding: 1px 7px; margin-left: 4px; font-size: 0.72rem; font-weight: 700; }' +
    '.check-count:empty { display: none; }' +
    '.check-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 8px 0; border-bottom: 1px solid #e2e2e2; font-size: 0.88rem; line-height: 1.5; }' +
    '.check-level { width: 64px; text-align: center; border: 1px solid #777; border-radius: 4px; padding: 1px 0; font-size: 0.72rem; font-weight: 700; color: #555; }' +
    '.check-level.problem { background: #8b1a1a; border-color: #8b1a1a; color: white; }' +
    '.check-text { flex: 1 1 200px; }' +
    '.check-row .btn { font-size: 0.8rem; padding: 4px 10px; text-decoration: none; }' +
    // Thumb-sized on a phone, where these are the way to the part that needs fixing
    '@media (max-width: 720px) { .check-row .btn { min-height: 44px; padding: 10px 14px; font-size: 0.85rem; } }' +
    '.check-line { font-size: 0.9rem; color: #555; margin: 10px 0; }';

  function problemsIn(findings) {
    return findings.filter(function(f) { return f.level === 'problem'; });
  }

  // The words behind the number in the sidebar; '' when there is no number.
  function countLabel(n) {
    return n ? n + (n === 1 ? ' problem' : ' problems') : '';
  }

  function dialogTitle(n) {
    return 'Before you print: ' + n + (n === 1 ? ' thing' : ' things') + ' to look at';
  }

  function make(tag, attrs, text) {
    var el = document.createElement(tag);
    Object.keys(attrs).forEach(function(name) { el.setAttribute(name, attrs[name]); });
    if (text) el.textContent = text;
    return el;
  }

  function line(text) { return make('div', { 'class': 'check-line' }, text); }

  // The dialog, and the finding rows it shares with the panel. config is as for
  // create() below.
  function makeDialog(config) {
    var dialog = null;  // the open dialog
    var opener = null;  // what had the focus before it opened

    if (!document.getElementById(STYLE_ID)) {
      document.head.appendChild(make('style', { id: STYLE_ID }, CSS));
    }
    if (config.keyboard && window.spaListen) {
      spaListen(document, 'keydown', function(ev) {
        // Escape on a message shown over the dialog dismisses only the message
        if (ev.key !== 'Escape' || !dialog || document.querySelector('.app-dialog-overlay')) return;
        ev.preventDefault();
        closeDialog();
      });
    }

    function missingLines() {
      return (config.missing ? config.missing() : []).map(line);
    }

    // One finding: its level in words, its text, and the one thing to do about it.
    function row(f, doc) {
      var el = make('div', { 'class': 'check-row' });
      var action;
      if (f.target.type === 'link') {
        // A plain link: the router flushes a pending autosave before leaving.
        action = make('a', { href: f.target.href }, f.target.label);
      } else {
        action = make('button', { type: 'button' }, config.goLabel(f.target.id));
        action.onclick = function() { closeDialog(); config.goTo(f.target.id, doc); };
      }
      action.className = 'btn btn-secondary';
      el.append(
        make('span', { 'class': 'check-level ' + f.level }, f.level === 'problem' ? 'Problem' : 'Note'),
        make('span', { 'class': 'check-text' }, f.text),
        action);
      return el;
    }

    function closeDialog() {
      if (!dialog) return;
      dialog.remove();
      dialog = null;
      if (config.keyboard && opener && opener.focus) opener.focus({ preventScroll: true });
      opener = null;
    }

    function openDialog(problems, doc) {
      closeDialog();
      opener = document.activeElement;
      dialog = make('div', {
        id: 'checkDialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'checkDialogTitle',
        style: 'display:flex;position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:200;align-items:center;justify-content:center'
      });
      dialog.onclick = function(ev) { if (ev.target === dialog) closeDialog(); };
      var box = make('div', { style: 'background:white;border-radius:10px;padding:24px 28px;width:560px;max-width:calc(100vw - 48px);max-height:80vh;overflow:auto;box-shadow:0 8px 32px rgba(0,0,0,0.25)' });
      var list = make('div', { id: 'checkDialogBody' });
      list.append.apply(list, problems.map(function(f) { return row(f, doc); }).concat(missingLines()));
      var buttons = make('div', { style: 'display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:18px' });
      var anyway = make('button', { 'class': 'btn btn-secondary' }, 'Generate PDF anyway');
      anyway.onclick = function() { closeDialog(); config.print(doc); };
      var back = make('button', { 'class': 'btn btn-primary', id: 'checkDialogBack' }, 'Go back');
      back.onclick = closeDialog;
      buttons.append(anyway, back);
      box.append(
        make('h3', { id: 'checkDialogTitle', style: 'color:#1a4a1a;font-size:1.05rem;margin-bottom:12px' }, dialogTitle(problems.length)),
        list,
        make('div', { 'class': 'hint-block', id: 'checkDialogScope', style: 'margin-top:14px' }, config.scopeNote),
        buttons);
      dialog.append(box);
      document.body.appendChild(dialog);
      back.focus();
    }

    // Open the PDF, or first the dialog when the findings hold a problem. Call
    // it straight from the click (no await), and the dialog's own button does
    // the same, so popup blockers allow the window. A page that prints several
    // documents says which one in `doc`; config.print and config.goTo get it back.
    function print(findings, doc) {
      var problems = problemsIn(findings);
      if (problems.length) openDialog(problems, doc);
      else config.print(doc);
    }

    return { row: row, missingLines: missingLines, print: print };
  }

  // Just the dialog, for a page without the panel. Call it from the page's own
  // script, once per visit. config is as for create(), without `groups`.
  function dialog(config) {
    return { print: makeDialog(config).print };
  }

  // One page's panel. Call it from the page's own script, once per visit.
  //   scopeNote  what the check can and can't tell, always on show
  //   groups     [[finding group, its heading], …] in display order
  //   goLabel    section id → the words on the button that goes there
  //   goTo       section id → goes there
  //   print      opens the PDF
  //   missing    optional; returns a sentence for each thing the last group had
  //              to do without
  //   keyboard   true: Escape closes the dialog, and focus goes back to where it
  //              was when the dialog opened
  function create(config) {
    // Taken now, so that a save still in flight when the page is left can't
    // write this page's findings into the next page's panel.
    var body = document.getElementById('checkBody');
    var count = document.getElementById('checkCount');
    var shared = makeDialog(config);

    document.getElementById('checkScope').textContent = config.scopeNote;

    // Replace the panel's list with one sentence.
    function message(text) {
      body.replaceChildren(line(text));
    }

    // Show the findings in the panel and their number in the sidebar.
    function show(findings) {
      var problems = problemsIn(findings).length;
      count.textContent = problems || '';
      count.title = countLabel(problems);

      // Leave an unchanged list alone, so an autosave doesn't replace a button
      // just as it is being used.
      var missing = shared.missingLines();
      var state = JSON.stringify([missing.map(function(el) { return el.textContent; }), findings]);
      if (body.getAttribute('data-state') === state) return;
      body.setAttribute('data-state', state);
      body.textContent = '';
      config.groups.forEach(function(group, i) {
        var rows = findings.filter(function(f) { return f.group === group[0]; })
          .map(function(f) { return shared.row(f); });
        if (i === config.groups.length - 1) rows = rows.concat(missing);
        if (!rows.length) return;
        body.append.apply(body, [make('div', { 'class': 'section-subtitle' }, group[1])].concat(rows));
      });
      if (!body.firstChild) message('Nothing found.');
    }

    return { show: show, message: message, print: shared.print };
  }

  var api = { create: create, dialog: dialog, countLabel: countLabel, dialogTitle: dialogTitle };
  if (typeof window !== 'undefined') window.CheckPanel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
