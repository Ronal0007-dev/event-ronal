# Package payments

## Credit packages

Every newly registered user receives 2 SMS credits and 2 WhatsApp credits. Package credit quantities are added independently to both balances:

| Package | Price | SMS credits | WhatsApp credits |
|---|---:|---:|---:|
| Standard | TSh 50,000 | 50 | 50 |
| Tier 1 | TSh 120,000 | 100 | 100 |
| Tier 2 | TSh 300,000 | 200 | 200 |
| Tier 3 | TSh 400,000 | 300 | 300 |

## SplashPay configuration

Set these variables in the server environment (never in browser code):

```text
SPLASHPAY_ENV=sandbox
SPLASHPAY_API_KEY=pk_test_...
SPLASHPAY_API_SECRET=sk_test_...
SPLASHPAY_WEBHOOK_SECRET=...
```

Use the matching production credentials and `SPLASHPAY_ENV=production` when going live. SplashPay's sandbox and production credentials are not interchangeable. The service uses:

- Sandbox: `https://sandbox-api.splashpay.co.tz/api/v1`
- Production: `https://api.splashpay.co.tz/api/v1`

Register the public HTTPS webhook URL `https://your-domain/webhooks/splashpay` in the SplashPay merchant dashboard. The webhook endpoint reads the raw request body, verifies `HMAC-SHA256(timestamp + "." + raw body)` using `SPLASHPAY_WEBHOOK_SECRET`, and rejects invalid signatures. Webhook timestamps are included in the signed data; duplicate callbacks are safe because successful package purchases are locked and credited once per payment reference.

Users select a package, enter a Tanzanian mobile money number, and explicitly confirm before a request is made. SplashPay initiation is treated as pending and does not add credits. Only a signed `payment.success` callback with the stored reference, matching TZS amount, and matching currency adds credits.

Administrators can grant the same package tiers from the admin account directory without initiating a payment. These grants are recorded separately from SplashPay purchases.

After adding the model, restart the application so Sequelize creates the `package_purchases` table. For existing accounts, the new 2-credit allowance applies to new registrations; existing balances are not overwritten.
