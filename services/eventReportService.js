'use strict';
const PDFDocument = require('pdfkit');
const fontkit = require('fontkit');
const {
  formatDateTime,
  formatShortDateTime
} = require('../utils/format');
const {
  invitationSent
} = require('./invitationStatsService');

const regularFont = require.resolve('@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf');
const boldFont = require.resolve('@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf');
const font = fontkit.openSync(regularFont);

function reportRow(guest, previouslySent) {
  return {
    name: [guest.honorific, guest.guestName].filter(Boolean).join(' '),
    phone: `+${guest.phoneNumber}`,
    card: guest.cardType,
    sms: guest.smsStatus.replace(/_/g, ' '),
    whatsapp: guest.whatsappStatus.replace(/_/g, ' '),
    checkin: guest.attendanceStatus === 'ATTENDED' ? 'Checked in' : 'Not checked in',
    checkedInAt: formatShortDateTime(guest.checkedInAt) || '-',
    invited: invitationSent(guest, previouslySent),
  };
}

function reportData(event, guests, previouslySent) {
  const rows = guests.map((guest) => reportRow(guest, previouslySent));
  return {
    name: event.eventName,
    category: event.category,
    date: formatDateTime(event.eventDate),
    venue: [event.venue, event.venueAddress].filter(Boolean).join(', '),
    rows,
    total: rows.length,
    invited: rows.filter((row) => row.invited).length,
    attended: rows.filter((row) => row.checkin === 'Checked in').length,
    ticketSales: event.ticketSales || null,
  };
}

function createPdfWriter(data) {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: 36,
    compress: false
  });
  doc.registerFont('Report', regularFont);
  doc.registerFont('ReportBold', boldFont);
  const printable = (value) => Array.from(String(value ?? '')).map((character) => (
    character === '\n' || font.hasGlyphForCodePoint(character.codePointAt(0)) ?
    character :
    `[U+${character.codePointAt(0).toString(16).toUpperCase()}]`
  )).join('');
  const left = 36;
  const width = doc.page.width - 72;
  doc.fillColor('#244b38').font('ReportBold').fontSize(22).text('Event report', left, 36);
  doc.fillColor('#17251d').fontSize(15).text(printable(data.name), {
    width
  });
  doc.font('Report').fontSize(10).fillColor('#45554b')
    .text(`${printable(data.category)}  |  ${printable(data.date)}`, {
      width
    })
    .text(printable(data.venue), {
      width
    })
    .moveDown(.5)
    .text(`Guests added: ${data.total}     Invitations sent: ${data.invited}     Checked in: ${data.attended}`, {
      width
    })
    .text('Invitations sent means accepted for sending by at least one provider, not confirmed delivery.', {
      width
    })
    .text('SMS and WhatsApp show the current invitation status.', {
      width
    })
    .text('Times shown in East Africa Time.', {
      width
    });
  if (data.ticketSales) {
    doc.moveDown(.35).font('ReportBold').fontSize(11).fillColor('#244b38').text('Ticket sales');
    doc.font('Report').fontSize(9).fillColor('#45554b')
      .text(`Paid ticket revenue: TSh ${Number(data.ticketSales.grossRevenue || 0).toLocaleString('en-US')}`, {
        width
      });
    for (const tier of data.ticketSales.tiers) {
      doc.text(`${printable(tier.name)} · TSh ${Number(tier.price).toLocaleString('en-US')} · ${tier.sold} sold · ${tier.reserved} reserved · ${tier.available} available`, {
        width
      });
    }
  }
  if (data.announceSubstitutions || (data.rows || []).some((row) =>
      Object.values(row).some((value) => Array.from(String(value ?? '')).some((character) =>
        character !== '\n' && !font.hasGlyphForCodePoint(character.codePointAt(0)))))) {
    doc.text('Unsupported characters are shown as Unicode code points in brackets.', {
      width
    });
  }
  doc.moveDown(.8);
  const columns = [
    ['Guest', 'name', 148],
    ['Phone', 'phone', 90],
    ['Card', 'card', 44],
    ['SMS', 'sms', 58],
    ['WhatsApp', 'whatsapp', 63],
    ['Invited', 'invited', 58],
    ['Attendance', 'checkin', 95],
    ['Checked in at', 'checkedInAt', width - 556],
  ];
  const tableHeader = () => {
    const top = doc.y;
    doc.rect(left, top, width, 25).fill('#e8f0ea');
    let x = left;
    for (const [label, , columnWidth] of columns) {
      doc.fillColor('#244b38').font('ReportBold').fontSize(8).text(label, x + 4, top + 7, {
        width: columnWidth - 8
      });
      x += columnWidth;
    }
    doc.y = top + 25;
  };
  tableHeader();
  if (!data.total) doc.fillColor('#45554b').font('Report').fontSize(10).text('No guests added.', left + 4, doc.y + 10);
  let rowIndex = 0;
  return {
    doc,
    writeRow(row) {
      const printableRow = Object.fromEntries(Object.entries({
        ...row,
        invited: row.invited ? 'Yes' : 'No',
      }).map(([key, value]) => [key, printable(value)]));
      doc.font('Report').fontSize(8);
      const height = Math.max(22, ...columns.map(([, key, columnWidth]) =>
        doc.heightOfString(printableRow[key], {
          width: columnWidth - 8
        }) + 10));
      if (doc.y + height > doc.page.height - 36) {
        doc.addPage();
        tableHeader();
      }
      const top = doc.y;
      if (rowIndex % 2 === 1) doc.rect(left, top, width, height).fill('#f5f7f5');
      let x = left;
      for (const [, key, columnWidth] of columns) {
        doc.fillColor('#17251d').font('Report').fontSize(8).text(printableRow[key], x + 4, top + 5, {
          width: columnWidth - 8
        });
        x += columnWidth;
      }
      doc.y = top + height;
      rowIndex += 1;
    },
    end() {
      doc.end();
    },
  };
}

function generatePdf(data) {
  return new Promise((resolve, reject) => {
    const writer = createPdfWriter(data);
    const chunks = [];
    writer.doc.on('data', (chunk) => chunks.push(chunk));
    writer.doc.on('error', reject);
    writer.doc.on('end', () => resolve(Buffer.concat(chunks)));
    for (const row of data.rows) writer.writeRow(row);
    writer.end();
  });
}

module.exports = {
  reportData,
  reportRow,
  createPdfWriter,
  generatePdf
};
