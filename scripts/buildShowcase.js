'use strict';
/**
 * Renders landing-page invitation and ticket samples with the real generators.
 * Rebuild all with npm run showcase, or only tickets with npm run showcase -- --tickets-only.
 */
process.env.APP_URL = 'https://yourdomain.com';
process.env.CARD_STORAGE_PROVIDER = 'local';
const path = require('path');
const fs = require('fs/promises');
const sharp = require('sharp');
const { generateCard } = require('../services/cardGeneratorService');
const { DESIGNS } = require('../services/templateDesigns');
const { renderTicket } = require('../services/ticketGeneratorService');

const OUT = path.join(__dirname, '..', 'public', 'img', 'showcase');
const when = (iso) => new Date(`${iso}+03:00`);

const SAMPLES = {
  birthday: { design: 'birthday-05-burgundy-envelope', color: '#e4572e', event: "Asha's 30th Birthday", guest: 'Baraka Mwita', venue: 'Slipway', venueAddress: 'Msasani, Dar es Salaam', date: '2026-12-19T18:00' },
  wedding: { design: 'wedding-06-blush-arch', color: '#b4455f', event: "Juma & Neema's Wedding", guest: 'Mama Zawadi', venue: 'Mlimani City Hall', venueAddress: 'Dar es Salaam', date: '2026-12-12T16:00', type: 'Double', brideName: 'Neema', groomName: 'Juma', hostFamily: 'The families of Juma and Neema', receptionDetails: 'Reception follows at the same venue', rsvpDetails: 'Kindly reply by 1 December', familyDescriptionEn: 'The families of {{eventName}} warmly invite you to celebrate this special occasion.', familyDescriptionSw: 'Familia ya Bwana na Bibi {{eventName}} inapenda kuwakaribisha kusherehekea siku hii maalum.', roseCorners: true },
  anniversary: { design: 'anniversary-05-gilded-lilies', color: '#c9a227', event: 'Mushi Family 25th Anniversary', guest: 'Mzee Peter Mushi', venue: 'Kilimanjaro Hotel', venueAddress: 'Arusha', date: '2026-12-27T19:00', type: 'Double' },
  engagement: { design: 'engagement-15-satin', color: '#c46a3a', event: 'Amani & Rehema Engagement', guest: 'Dada Joyce', venue: 'Njiro Gardens', venueAddress: 'Arusha', date: '2026-11-28T15:00' },
  'baby-shower': { design: 'baby-shower-05-sage-nursery', color: '#4f9a89', event: "Baby Tumaini's Shower", guest: 'Shangazi Rose', venue: 'Mikocheni B', venueAddress: 'Dar es Salaam', date: '2026-12-05T14:00' },
  'bridal-shower': { design: 'bridal-shower-05-petal-watercolour', color: '#d4688a', event: "Neema's Kitchen Party", guest: 'Mama Asha', venue: 'Sea Cliff Courtyard', venueAddress: 'Dar es Salaam', date: '2026-11-29T15:30' },
  'retirement-farewell': { design: 'retirement-farewell-05-editorial', color: '#d9801f', event: 'Mzee Salim', guest: 'Mwalimu Hamisi', venue: 'Dodoma Secondary School Hall', venueAddress: 'Dodoma', date: '2026-12-10T11:00' },
  graduation: { design: 'graduation-03-navy-honours', color: '#9a763c', event: 'Graduation Celebration', graduateName: 'Grace Mollel', graduationYear: 2026, graduationMessage: 'Please join us to celebrate this achievement.', venue: 'UDOM Main Campus', venueAddress: 'Dodoma', date: '2026-12-18T10:00', rsvpDetails: 'RSVP by 10 December · +255 712 345 678', guest: 'Grace Mollel' },
  'send-off': { design: 'send-off-04-woven-paths', color: '#178c8c', event: "Grace's Send-off", guest: 'Kaka Emmanuel', venue: 'Mwanza Gymkhana Club', venueAddress: 'Mwanza', date: '2026-12-13T17:00' },
  confirmation: { design: 'confirmation-05-crimson-dove', color: '#c9a227', event: 'Kipaimara ya Daudi', guest: 'Familia ya Kimaro', venue: 'Parokia ya Mt. Joseph', venueAddress: 'Moshi', date: '2026-12-06T09:30', type: 'Double' },
};

const TICKET_SAMPLES = {
  movie: { design: 'classic', color: '#375534', event: 'Under the Stars Movie Night', venue: 'The Green Courtyard', date: '2027-12-20T19:00', details: { movieTitle: 'Under the Stars' } },
  'sports-marathon': { design: 'corporate', color: '#0F2A1D', event: 'Dar City Marathon', venue: 'National Stadium', date: '2027-12-20T06:00', details: { distance: '10 km run' } },
  'comedy-show': { design: 'retro', color: '#F4A261', event: 'Friday Laughs Live', venue: 'The Comedy Room', date: '2027-12-18T20:00', details: { performers: 'Featured comedians' } },
  'music-concert': { design: 'marquee', color: '#0E4EB2', event: 'Summer Live Sessions', venue: 'Mlimani City Grounds', date: '2027-12-26T18:00', details: { performers: 'Live performances' } },
};

(async () => {
  await fs.mkdir(OUT, { recursive: true });
  for (const [category, s] of Object.entries(process.argv.includes('--tickets-only') ? {} : SAMPLES)) {
    const template = { designKey: s.design, qrPositionX: 390, qrPositionY: 1040, namePositionX: 540, namePositionY: 700 };
    const event = { id: 'demo', category, eventName: s.event, graduateName: s.graduateName, graduationYear: s.graduationYear, graduationMessage: s.graduationMessage, graduationClosing: s.graduationClosing, familyDescriptionEn: s.familyDescriptionEn, familyDescriptionSw: s.familyDescriptionSw, brideName: s.brideName, groomName: s.groomName, hostFamily: s.hostFamily, receptionDetails: s.receptionDetails, rsvpDetails: s.rsvpDetails, roseCorners: Boolean(s.roseCorners), eventDate: when(s.date), venue: s.venue, venueAddress: s.venueAddress, accentColor: s.color, customBackgroundUrl: null };
    const guest = { guestName: s.guest, cardType: s.type || 'Single', qrToken: `sample-${category}` };
    const url = await generateCard({ guest, event, template });
    const file = path.join(__dirname, '..', 'public', url);
    await sharp(file).resize(600, 833).jpeg({ quality: 80, mozjpeg: true }).toFile(path.join(OUT, `${category}.jpg`));
    await fs.unlink(file);
    console.log('showcase', category);
  }
  for (const [category, s] of Object.entries(TICKET_SAMPLES)) {
    const image = await renderTicket({
      booking: { source: 'SAMPLE', reference: 'SAMPLE' },
      guest: { guestName: 'Sample Attendee' },
      event: { category, eventName: s.event, eventDate: when(s.date), venue: s.venue, venueAddress: 'Dar es Salaam', accentColor: s.color, bookingDetails: { ...s.details, ticketDesign: s.design } },
      tier: { name: 'Standard' },
    });
    await fs.writeFile(path.join(OUT, `${category}-ticket.jpg`), image);
    console.log('ticket showcase', category);
  }
  console.log(`${DESIGNS.length} designs available.`);
})().catch((e) => { console.error(e); process.exit(1); });
