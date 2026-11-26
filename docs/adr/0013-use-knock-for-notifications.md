# Use Knock as Cadence's notification vendor

Cadence delivers Notifications through one hosted vendor, and that vendor is Knock. It is the only vendor we compared that meets all of our requirements on its free plan: 10K messages a month, signed user tokens (RS256 JWTs that our server signs for whoever is in the session) required in production, preferences stored per category and per channel, a headless feed API for the Notification Feed we build ourselves, and a Node SDK for sending.

## Considered Options

- **MagicBell.** It supports web push natively and has user JWTs and category × channel preferences, but the free plan allows only 1K deliveries a month and the next tier costs $249/mo. Native web push wasn't worth that, because email is our main channel outside the app and web push is only an extra channel people opt into.
- **Courier.** The runner-up: scoped JWTs, topic × channel preferences, and pay-as-you-go pricing at $0.005 per send. Web push needs OneSignal or FCM. It is our fallback if Knock's pricing forces a switch.
- **Novu Cloud.** It has the cheapest paid tier, but feed auth is a static HMAC with no expiry and preferences have no categories.
- **SuprSend.** Vendor-stored preferences aren't on the free plan, and category preferences need the $250/mo tier.

## Consequences

- Email goes through Resend, connected to Knock as its email provider.
- Knock has no first-party web push, so it would need Firebase Cloud Messaging, a service worker and a permission prompt. Web push is out of scope; Notifications go to the Notification Feed and, for some, email.
- Knock's first paid tier jumps to $250/mo for 50K messages.
- The Notification Feed, signed tokens, preferences and user sync will all be built against Knock's model, so switching vendors later means reworking all four.
