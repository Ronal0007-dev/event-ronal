# Public event bookings

Movie screenings, sports and marathons, comedy shows, music concerts, educational events and business events use generated landscape QR tickets, not invitation cards. Each reservation is for one attendee; seat selection and multi-ticket orders are not currently supported.

Active ticket events with a public booking link are listed publicly on the home page and at `/discover`. The home page shows the five most recently created; the directory can show latest, upcoming, or past events. Creating an event makes it discoverable, including before ticket tiers are added. Invitation-only events are not listed.

Public event addresses use the event name and number, for example `/e/summer-concert-123`. The number identifies the event, so previously shared links continue working if the event is renamed. Older `/book/...` links also remain valid.

Organisers can add, replace, or remove an optional cover in the event form. Covers appear in the organiser dashboard and public listings, and form a hero behind the event details on the organiser and booking pages. Hero images fill the area without distortion and may be cropped. Upload a JPG, PNG, or WebP of up to 1 MB and 40 megapixels; cover files are stored in `public/uploads`, so this directory must be shared and persistent across application instances. Existing events without covers use a category placeholder in listings.

## Set up an event

1. Create a booking event from the organiser dashboard.
   Choose a ticket design and colour in the creation form. The previews are samples with invalid QR codes; issued tickets include the attendee and event details. To change the design later, use **Edit event**; issued tickets will be regenerated.
2. Open **Manage ticket tiers** on the event page.
3. Add Standard, VIP, or custom ticket types (for example VIP I or VIP II), each with a whole-number public price of at least TSh 1 and a capacity. Add as many as needed; neither Standard nor VIP is required.
4. Share the public booking link shown on the event page.
5. To issue a complimentary ticket, use the event's organizer dashboard. Only the event owner or an administrator can issue one; the action is capacity-limited and records the issuing account.

Each tier tracks sold tickets and temporary pending-payment reservations separately. Capacity cannot be reduced below its sold and reserved count. A tier can be taken off sale without deleting its booking history.
The organiser's recently issued tickets list shows confirmed tickets, newest first, with 10 per page; older tickets remain accessible through pagination.
The guest and attendee searches match the beginning of a name or stored phone number and show up to 20 results per page. Booking search indexes are created by the application's normal model synchronization at startup; back up the database before upgrading and allow time for index creation on large booking tables.

## Payments and entry

Public reservations require payment through the existing SplashPay mobile-money integration. Set `SPLASHPAY_API_KEY`, `SPLASHPAY_API_SECRET`, `SPLASHPAY_ENV`, and `SPLASHPAY_WEBHOOK_SECRET` as for package payments, and configure SplashPay to send signed payment callbacks to the existing `/webhooks/splashpay` endpoint. Complimentary tickets are issued only by an authorized organizer or administrator and do not contact SplashPay.

Pending payments hold one ticket for 20 minutes. A ticket image and unique QR entry token are generated only after verified payment or authorized complimentary issuance. The public ticket page and gate scanner handle entry. Failed or cancelled payments release the hold. A successful callback received after a reservation has expired is marked for organiser review rather than over-selling the tier.

Ticket images generated before the QR-code fix must be replaced: open the attendee's ticket link or the organiser's event page to regenerate them, then share or download the updated image. Previously downloaded or WhatsApp-delivered images remain invalid and are not resent automatically. Configure `APP_URL` to the publicly reachable application URL so phone cameras can open the verification page.

For paid bookings, attendees provide a separate WhatsApp number. Once payment is verified, a durable job sends the ticket image with a short message and a link to its download page. Newly issued complimentary tickets use the attendee phone number for WhatsApp and enter the same queue; previously issued tickets are not sent retroactively. One organiser WhatsApp credit is reserved per ticket and refunded after a terminal failure detected by the queue. If no credit is available, the ticket remains confirmed and delivery is marked failed; the ticket can still be opened from the confirmation. Provider acceptance does not guarantee delivery; later WhatsBox delivery failures are not currently reconciled. Local simulated bookings also queue a message and can consume credits.

Ticket messaging requires a linked WhatsApp provider, a publicly reachable HTTPS `APP_URL`, and a publicly accessible HTTPS ticket image or configured object storage. The `log` provider does not deliver tickets; those jobs fail and their credits are refunded. See [Messaging queue and card object storage](messaging-and-storage.md). Before upgrading an existing database, back it up and run `node scripts/migrateTicketMessaging.js` to add the WhatsApp number and ticket job type. This targeted migration does not drop foreign keys. Restart all application workers after upgrading. Pending bookings made before the upgrade have no WhatsApp number and cannot be sent automatically.

### Local checkout testing

Set `NODE_ENV=development` and `TICKET_TEST_PAYMENTS=true` in the local environment, then restart the app. Only requests when both are set bypass payment, regardless of host or proxy, so never expose such an instance publicly. The booking page and ticket clearly identify the simulated payment, and no money is collected. Test bookings use ticket capacity and produce scannable tickets but are excluded from paid revenue. Use a separate test database and test events; disable the flag after testing. Never enable it against a shared or production database.

Ticket events store a general description and category-specific details: film title/language/rating/runtime; race or sport distance/route/cut-off; comedy performers/age restriction/duration; music performers/genre/doors-open time; or optional topic, speakers and format for educational and business events.

For an existing database, back it up and stop all application workers before running `node scripts/migrateTicketCategories.js`, then restart them. This targeted migration extends the event and template category enums without dropping foreign keys; it rejects unexpected column definitions. New databases receive the categories at startup. The full migration also includes this change.

Event creation checks the database category enum before saving. If the schema is outdated, creation is refused instead of allowing MySQL to store an empty category. A previously saved event with an empty category needs administrator review: the original category cannot be inferred reliably from the empty value, and the migration does not repair that event.

Before deploying, back up the database and run `npm run migrate` to add ticket tables, booking tokens, event details, complimentary issuer fields, and the new event categories. Do not run this schema migration against production without the usual backup and deployment checks.

## Ticket designs

All ticket designs share one master layout (details and artwork on the left, perforated divider, QR stub with the Digify logo and admission number on the right). Designs (Modern, Vibrant, Bold, Retro, Luxury, Corporate) only change colours, patterns and typography; the illustrations follow the event type. Tickets are 1800 x 660 px. Event details wrap, including long unbroken words; when the available space is exhausted, values are shortened with an ellipsis. Full descriptions and category details remain on the public ticket page. Previews are available as `/ticket-preview/<design>?color=%23rrggbb&category=<category>` with `&format=png` (2x) or `&format=pdf` for print.

Movie tickets use the film title as their main heading, falling back to the event name if an older event has no film title. The left-side details omit the film title and event description; both remain on the public ticket page. Other ticket categories use the event name.

Existing tickets are regenerated with the updated layout when the organiser opens the event or an attendee opens their ticket page. Previously downloaded or delivered images do not change automatically and must be shared again.
