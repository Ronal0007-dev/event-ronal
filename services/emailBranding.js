'use strict';

const path = require('path');

const logoCid = 'digify-logo@digify.co.tz';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function textToHtml(text) {
  return String(text).split(/(https?:\/\/[^\s<>"]+)/g).map((part, index) => {
    if (index % 2 === 0) return escapeHtml(part).replace(/\r?\n/g, '<br>');
    const url = escapeHtml(part);
    return `<a href="${url}" style="color:#2e688c;overflow-wrap:anywhere;">${url}</a>`;
  }).join('');
}

function brandedEmail({ text, html }) {
  return {
    text: `${text.trimEnd()}\n\n--\nDigiFy\nWebsite: https://www.digify.co.tz\nPhone: +255772106878`,
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f5f7f9;font-family:Arial,Helvetica,sans-serif;color:#172c37;">
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #dce7ec;border-radius:12px;">
<tr><td align="center" style="padding:24px 28px;border-bottom:1px solid #dce7ec;text-align:center;"><a href="https://www.digify.co.tz"><img src="cid:${logoCid}" width="150" alt="DigiFy" style="display:inline-block;width:150px;max-width:100%;height:auto;border:0;"></a></td></tr>
<tr><td style="padding:28px;font-size:16px;line-height:1.6;overflow-wrap:anywhere;">${html || textToHtml(text)}</td></tr>
<tr><td style="padding:22px 28px;border-top:1px solid #dce7ec;background:#f5f7f9;color:#506773;font-size:14px;line-height:1.8;">
<strong style="color:#172c37;">DigiFy</strong><br>
<img src="cid:digify-website-icon@digify.co.tz" width="16" height="16" alt="" aria-hidden="true" style="vertical-align:middle;border:0;"> <a href="https://www.digify.co.tz" style="color:#2e688c;">www.digify.co.tz</a>
&nbsp; | &nbsp; <img src="cid:digify-phone-icon@digify.co.tz" width="16" height="16" alt="" aria-hidden="true" style="vertical-align:middle;border:0;"> <a href="tel:+255772106878" style="color:#2e688c;">+255772106878</a>
</td></tr></table></body></html>`,
    attachments: [{
      filename: 'digify-logo.png',
      path: path.join(__dirname, '..', 'public', 'img', 'showcase', 'digify-email-logo.png'),
      cid: logoCid,
      contentDisposition: 'inline',
    }, {
      filename: 'material-language.png',
      path: path.join(__dirname, '..', 'public', 'img', 'showcase', 'material-language.png'),
      cid: 'digify-website-icon@digify.co.tz',
      contentDisposition: 'inline',
    }, {
      filename: 'material-call.png',
      path: path.join(__dirname, '..', 'public', 'img', 'showcase', 'material-call.png'),
      cid: 'digify-phone-icon@digify.co.tz',
      contentDisposition: 'inline',
    }],
  };
}

module.exports = { brandedEmail, escapeHtml };
