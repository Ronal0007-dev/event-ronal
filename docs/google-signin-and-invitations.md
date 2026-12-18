# Google sign-in and invitation card preferences

## Google sign-in/up

Create a Google OAuth 2.0 Web application client. Add the exact redirect URI for the deployment:

```text
http://localhost:3000/auth/google/callback
https://your-domain/auth/google/callback
```

Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` on the server. The sign-in and sign-up pages always show Google buttons; they are active only when both credentials are configured. The flow requests OpenID Connect profile and email scopes, uses a per-session random OAuth state, and requires Google's email to be verified. Existing password accounts with the same verified email can link their Google identity; account credits and event records are retained. When linking an unconfirmed email registration, its unverified password and confirmation link are invalidated; the owner can set a password through password recovery. Confirmed new Google registrations notify the site owner, and each sign-in sends the user an email. The admin account directory displays each user's original sign-up method and most recent sign-in method.

Administrators can request a password reset from `/admin/login`. The recovery flow uses the normal SMTP configuration, responds generically for unknown email addresses, stores only a hash of the single-use token, and expires links after 30 minutes. Administrator passwords must be at least 12 characters. The application creates the `admin_password_resets` table during startup synchronization or `npm run migrate`.

## Account lockout and event access

Only the event owner or an authenticated administrator can access an event's private management page, scanner, or event APIs. Public booking and ticket links remain public.

Private `/api` requests are limited to 600 per minute per IP, with stricter existing limits for scans and payment initiation. Public booking-status requests are limited to 120 per minute per IP, and signed payment webhooks to 600 per minute per IP. Responses use HTTP 429 when a limit is reached. These application counters are per process and reset on restart; multi-worker deployments should also enforce shared limits at their reverse proxy. Configure the trusted proxy to replace client-supplied forwarding headers.

Five consecutive incorrect passwords temporarily block sign-in for five minutes. Attempts during that period do not extend it. Afterward, a correct password or verified Google sign-in clears the failures; the next incorrect password permanently locks the account until an administrator selects **Unlock account** in the account directory. Both password and Google sign-in are blocked while a lock is active. Permanent lockout invalidates existing organiser sessions; unlocking does not restore them or change the password. Users can request a password reset separately.

At each temporary or permanent lock, the application emails the verified account owner and `REGISTRATION_NOTIFICATION_EMAIL` (default `digify.event@gmail.com`). Configure SMTP as for account confirmation. Delivery failures are logged and shown on the lockout page; notifications are not retried automatically. Per-account lockout state is stored in the database, while the existing IP-based request limiter is separate.

Before upgrading an existing database, back it up and stop all application workers. Run `node scripts/migrateLoginLockout.js`, then restart the workers. This targeted migration adds the lockout and session-version columns without changing existing account passwords or verification status. New databases receive these columns at startup. Do not run migrations against a shared or production database without approval and deployment checks.

Signed-in users can update their full name and Tanzanian mobile number in the **Your profile** section of the dashboard. The phone number is optional; leaving it blank removes it from the account.

## Event invitation cards

The landing page shows the DigiFy startup animation for two seconds once per browser tab session. The guest table displays 20 guests per page. Template preview images may be cached for up to five minutes, and simultaneous identical GET requests in the browser share an in-flight request.

Each event category has at least three built-in card designs. Template seeding adds missing designs on application start and during the schema migration. Every event can choose English or Kiswahili for the card labels, include venue details, and optionally choose two dress-code colours. Default cards arrange the date and weekday, time, and venue and address in three columns with icons and separators. Editable defaults link the date and time to the same event date. Existing saved canvas layouts are not rearranged; select **Restore original template** in the studio to replace a saved design with the updated default. Organizers can enter separate optional family invitation wording in English and Kiswahili; the card displays the version matching its selected language. Organizers can edit each translation independently, and `{{eventName}}` is replaced with the event name. They can also enable rose ornaments in diagonal corners. Add an optional guest title (Mr, Ms, Dr., Prof., or Mr&Mrs) when adding guests individually or through the optional `Title` column in a CSV/XLSX upload.

The **Design card** studio is available on every event. It provides text and decorative layers, backgrounds, zoom, orientation, layer order and undo/redo. The Gilded Lilies, Candlelit Garden and Forever Keepsake anniversary templates open as editable text and artwork layers; their milestone and invitation wording can be changed directly. Bound event details update the event when the canvas is saved; guest names and QR codes remain protected and are generated for each guest. Saving the canvas replaces the displayed template design, but **Restore original template** returns to the selected template. Apart from the layered retirement, birthday, anniversary, confirmation, bridal-shower and baby-shower templates described here, existing template artwork is not decomposed into editable layers. Custom image uploads remain available through the existing event editor rather than as canvas layers. Anniversary cards are exported at 2160 × 3000 pixels in portrait or 3000 × 2160 in landscape.

The Sage Nursery, Blush Blossom and Ivory Embrace baby-shower templates also open as editable layers. Their headings, event name, invitation wording and decorations can be personalized in the studio; date and venue remain bound to the event. Baby-shower exports use the same high-resolution dimensions and protected guest QR area.

Birthday templates are Burgundy Keepsake, Sage Ribbon and Velvet Bloom. Their text and decorative layers can be edited in the studio and exported at the same high resolution. On startup, template seeding replaces the four former birthday templates and remaps existing events to a new birthday design. Saved canvas edits and custom backgrounds are preserved; restoring a saved canvas returns to the replacement template. Older guest cards are refreshed when accessed.

Petal Watercolour, Pearl Ribbon and Blue Botanical bridal-shower templates provide editable headings, honoured-person event name, wording and decorative layers. Event date and venue stay synchronized with the event. They export at 2160 × 3000 pixels in portrait or 3000 × 2160 in landscape, with a protected guest name and QR area. Existing bridal-shower designs remain available.

Crimson Dove, Gilded Lilies and Rosary Grace confirmation templates include editable wording, cross, dove and botanical artwork. Enter the confirmand's name as the event name; date and venue stay synchronized with the event. Reception and RSVP wording can be edited on the canvas independently of the event form. The existing confirmation templates remain available, and exports use the same high-resolution guest-card dimensions.

Modern Editorial, Burgundy Heirloom and Sage Botanical replace the retirement-and-farewell templates. Enter the honouree's name as the event name and edit the heading, wording and decorations in the studio; date and venue remain bound to the event. Host, reception and RSVP wording on the canvas can be edited independently of the event form. Startup seeding remaps existing events in the shared retirement-and-farewell category, preserving custom backgrounds and saved canvases. Guest cards are refreshed when accessed, and exports use the same high-resolution guest-card dimensions.

Guest names, including an optional title, appear in bold with decorative details on every card, including graduation and studio designs. Long names wrap and shrink as needed. Older guest cards are regenerated when accessed so they receive the updated name treatment.

If card generation fails, the guest list displays an error instead of retrying indefinitely. Select **Generate cards** to retry; check the server logs if the error persists. The failure notice is held in memory and is cleared when the server restarts.

Canvas designs require the `events.canvasDesign` database column. Back up the database, run `npm run migrate`, and restart the app before using this version. The migration also reconciles template rows; it has not been run automatically by these changes.

Organizers can optionally add an invitation contact name and Tanzanian mobile number during registration or later from the dashboard. Both fields must be provided together; they appear on invitation cards so guests can contact the sender. The card footer contains only the DigiFy logo.

Run `npm run migrate` after deploying the new account/event/guest model fields, then restart the app. Existing events default to Kiswahili and no dress-code colours; legacy family wording remains available in the event's current card language until edited. Existing guests have no title by default and existing accounts have no invitation contact until added.

## Input handling

Text input is normalized and stripped of control characters before validation and storage. Passwords are type-checked but intentionally not trimmed or normalized, so a user's chosen password remains exact. HTML templates escape user values when rendering; card SVG text and colour values are separately escaped/validated.
