# Google sign-in and invitation card preferences

## Google sign-in/up

Create a Google OAuth 2.0 Web application client. Add the exact redirect URI for the deployment:

```text
http://localhost:3000/auth/google/callback
https://your-domain/auth/google/callback
```

Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` on the server. The sign-in and sign-up pages always show Google buttons; they are active only when both credentials are configured. The flow requests OpenID Connect profile and email scopes, uses a per-session random OAuth state, and requires Google's email to be verified. Existing password accounts with the same verified email can link their Google identity; account credits and event records are retained. The admin account directory displays each user's original sign-up method and most recent sign-in method.

Administrators can request a password reset from `/admin/login`. The recovery flow uses the normal SMTP configuration, responds generically for unknown email addresses, stores only a hash of the single-use token, and expires links after 30 minutes. Administrator passwords must be at least 12 characters. The application creates the `admin_password_resets` table during startup synchronization or `npm run migrate`.

Signed-in users can update their full name and Tanzanian mobile number in the **Your profile** section of the dashboard. The phone number is optional; leaving it blank removes it from the account.

## Event invitation cards

Each event category has at least three built-in card designs. Template seeding adds missing designs on application start and during the schema migration. Every event can choose English or Kiswahili for the card labels, include venue details, and optionally choose two dress-code colours. Cards use a bold, accent-coloured category heading such as “Birthday Invitation” or “Wedding Invitation”, followed by the event name. Kiswahili cards use a translated “Mwaliko wa …” category title. The date and time sit together in a highlighted panel; the house icon is centered above the venue details, which wrap to multiple lines when needed. Organizers can enter separate optional family invitation wording in English and Kiswahili; the card displays the version matching its selected language. Organizers can edit each translation independently, and `{{eventName}}` is replaced with the event name. They can also enable rose ornaments in diagonal corners. Add an optional guest title (Mr, Ms, Dr., Prof., or Mr&Mrs) when adding guests individually or through the optional `Title` column in a CSV/XLSX upload. The guest name uses a decorative serif italic style.

Organizers can optionally add an invitation contact name and Tanzanian mobile number during registration or later from the dashboard. Both fields must be provided together; they appear on invitation cards so guests can contact the sender. The card footer contains only the DigiFy logo.

Run `npm run migrate` after deploying the new account/event/guest model fields, then restart the app. Existing events default to Kiswahili and no dress-code colours; legacy family wording remains available in the event's current card language until edited. Existing guests have no title by default and existing accounts have no invitation contact until added.

## Input handling

Text input is normalized and stripped of control characters before validation and storage. Passwords are type-checked but intentionally not trimmed or normalized, so a user's chosen password remains exact. HTML templates escape user values when rendering; card SVG text and colour values are separately escaped/validated.
