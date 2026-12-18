# Messaging queue and card object storage

## Providers

SMS delivery uses NextSMS when `SMS_PROVIDER=nextsms`. Configure the API token from **Customer Profile → Customization → API Keys** as `NEXTSMS_API_TOKEN`, along with the approved `NEXTSMS_SENDER_ID`. The adapter sends the token as a Bearer credential in the `Authorization` header and uses the documented JSON endpoint `/api/sms/v2/text/single`; it does not use dashboard username/password authentication. See the [NextSMS API documentation](https://nextsms.co.tz/api-docs). Store the token only in the server environment.

For Beem, set `SMS_PROVIDER=beem`, `BEEM_API_KEY`, `BEEM_SECRET_KEY`, and an active approved `BEEM_SENDER_ID`, then restart the app. Beem has disabled the former `INFO` default. An accepted request is submitted for processing, not proof of handset delivery; check the Beem dashboard for balance, API errors, and delivery reports. See [Beem's SMS authentication guide](https://docs.beem.africa/guides/sms/authentication).

WhatsApp uses Reawap when `WHATSAPP_PROVIDER=reawap` (the default). Link a WhatsApp number in Reawap, create an API key for that number, then configure `REAWAP_API_KEY` on the application server. Invitation messages send the generated card as an image with its caption; thank-you messages use text. The adapter uses `POST https://reawap.com/api/v1/messages`, Bearer authentication, and a stable queue-job `Idempotency-Key` to prevent duplicate sends on retries. Card image URLs must be publicly reachable over HTTPS by Reawap.

Automatic attendance replies have been removed. Existing guest RSVP database fields are retained; gate check-in is unchanged. Disable any Reawap webhook configured for `/webhooks/reawap` in the Reawap dashboard.

Meta WhatsApp Cloud API remains available when `WHATSAPP_PROVIDER=cloudapi`; configure `WHATSAPP_CLOUD_TOKEN`, `WHATSAPP_CLOUD_PHONE_ID`, and optionally `WHATSAPP_CLOUD_API_VERSION`. Its free-form messages require the recipient to have messaged the business within 24 hours. Use `log` explicitly for development dry-runs.

Do not put provider credentials in source control or chat. Configure them as environment variables on the application host.

## Durable sending queue

Message jobs are persisted in the application's MySQL database; no Redis service is required. The application starts a bounded worker after database initialization. Jobs are claimed atomically, retried up to `MESSAGE_MAX_ATTEMPTS` with exponential backoff, and recovered after a worker lock expires. Credits are reserved in the same transaction that creates the queue entries, refunded after terminal failure, and kept after a successful provider acceptance. The worker stores pending/sent/failed state in delivery logs and guest status.

This is an at-least-once queue: a process crash after a provider accepts a message but before MySQL records success can cause a retry. For that rare failure window, a recipient may receive a duplicate. Tune concurrency, retries, and polling with `MESSAGE_WORKER_CONCURRENCY`, `MESSAGE_MAX_ATTEMPTS`, and `MESSAGE_QUEUE_POLL_MS`.

The `message_jobs` table is created automatically by the normal Sequelize startup sync and by `npm run migrate`.

## Event reports

Organizers and administrators can download a printable PDF report for each accessible event from their dashboards. It includes event details, guest and check-in totals, and each guest's current SMS and WhatsApp invitation status and check-in details.

The invited count is the number of current guests whose invitation was accepted for sending by at least one provider, counted once even if both channels or multiple attempts succeeded. It includes earlier successful queue jobs when a later attempt is pending or failed. Provider acceptance does not guarantee delivery; the `log` provider simulates acceptance. Reports display unsupported font characters as bracketed Unicode code points and show times in East Africa Time.

## Contabo Object Storage

Set `CARD_STORAGE_PROVIDER=contabo` to store generated JPEG invitation cards in a Contabo S3-compatible bucket. Configure:

- `OBJECT_STORAGE_ENDPOINT`: the S3 endpoint for the bucket's Contabo region.
- `OBJECT_STORAGE_REGION`: the region identifier required by that endpoint.
- `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_ACCESS_KEY`, and `OBJECT_STORAGE_SECRET_KEY`.
- Optionally `OBJECT_STORAGE_PUBLIC_URL` if the bucket or CDN has a public base URL.

Keep the bucket private when possible. If `OBJECT_STORAGE_PUBLIC_URL` is unset, the application creates expiring signed URLs for guest cards and WhatsApp image retrieval. Configure the endpoint and keys from the Contabo control panel; do not commit credentials. When `CARD_STORAGE_PROVIDER=local` (the default), cards remain in `public/generated-cards`.

After enabling object storage, open an event's guest list to regenerate older local cards into the configured bucket. The application only replaces an old card after its replacement was generated successfully. Generated-card objects are removed when replaced or when their guest/event is deleted.

## Invitation design studio

The event editor includes a live card preview and saves its typography, text alignment, scale, vertical position, letter spacing, wedding couple names, RSVP wording, accent palette, uploaded background, and optional personal logo. These settings are used when guest cards are generated; edits regenerate cards that have not already been delivered. Wedding stationery artwork takes Pinterest search results only as broad visual inspiration; all compositions are original and do not reproduce individual pins. Wedding previews use the original Allura script typeface (SIL Open Font License; see `public/fonts/OFL-Allura.txt`), and the same font is outlined into personalized couple names in generated cards.

The application startup seeder refreshes template names and adds missing designs; run `npm run seed` to refresh them without restarting the server. Card artwork uses renderer version 16, so existing guest cards are regenerated when an event is opened. Run `npm run migrate` only if the database still needs the studio event fields. Uploaded backgrounds, covers and logos must be JPG, PNG, or WebP files up to 1 MB and 40 megapixels. The application checks their signatures and decodes and re-encodes them before storing them with random names in the public uploads directory. Requests for uploads are served as images with script execution blocked. Route `/uploads` through the application rather than serving or executing files directly. The uploads directory includes an Apache `.htaccess` deny rule, but operators must ensure Apache honors it and configure equivalent denial for other web servers, including alternate paths to the directory.
