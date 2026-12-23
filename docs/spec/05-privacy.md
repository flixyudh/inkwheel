
# Inkwheel: Privacy and compliance spec

2026-12-21 · @Flix

This spec sets out how Inkwheel handles personal data and protects children under the privacy laws of every market it serves. It is a design spec, not legal advice; a lawyer in Indonesia and in each priority market should review it before launch. Systems referred to here are specified in the [Backend and systems spec](https://claude.ai/artifact/QcAbAqEm4AkGjbeuD87xGn) and the [Live-ops and admin spec](https://claude.ai/artifact/Ry6GuisQ6iLu7dyiBe4TYs).

## Who is responsible

Inkwheel is run by Yudi Iswandi, an individual in Indonesia, who is the controller of all player data and its data protection officer.

| Role | Who | Contact |
|---|---|---|
| Operator and controller | Yudi Iswandi, Indonesia | privacy@inkwheel.yudi.page |
| Data protection officer | Yudi Iswandi | privacy@inkwheel.yudi.page |
| Player support | Yudi Iswandi | In-game Contact support form, support@inkwheel.yudi.page |
| EU and UK representatives | None: Inkwheel is not offered in the EEA or the UK | Not applicable |

### Markets where Inkwheel is not offered

Inkwheel is not offered in the European Economic Area (the 27 EU member states plus Iceland, Liechtenstein and Norway) or the United Kingdom, because GDPR and UK GDPR require an operator outside them to appoint a local representative.

- **How the block works:** `/v1/boot`, `POST /v1/auth/guest` and every sign-in check the country of the connection’s IP address against the blocked list in config. A blocked country gets a full-screen notice (“Inkwheel isn’t available in your country yet”) and no account is created; nothing is stored about the visit beyond standard server logs, which are deleted after 30 days.
- **Existing accounts:** an account whose sign-ins come from a blocked country on 3 separate days is suspended and the player is offered account deletion.
- **Portals:** the game is not submitted to portals for blocked countries, and where a portal cannot limit countries, the in-game block still applies.
- **Marketing:** no advertising or promotion aimed at blocked countries, and the site’s pages do not offer EU or UK languages, currencies or prices.
- **Lifting the block** later needs an EU and a UK representative appointed first, then the GDPR and UK GDPR rows of the Laws table applied.

## Laws covered

Inkwheel follows the privacy laws of its open markets and blocks players in the EU and the UK, so GDPR and UK GDPR do not apply while the block stands; their rows below say what changes if the block is ever lifted. Where the laws differ, the game applies the strictest rule to every player unless a rule only makes sense in one market, so there is one system to build and test.

| Law | Applies because | Key requirements for Inkwheel |
|---|---|---|
| Indonesia: Personal Data Protection Law (UU 27/2022) | Operator and main market are in Indonesia | Legal basis for each use; children’s data needs parent or guardian consent ([Pasal 25](https://pasal.id/akn/id/act/uu/2022/27)); access, correction, consent withdrawal and restriction answered within 72 hours (Pasal 30, 32, 40, 41); breach notice to players and the authority within 72 hours; data protection impact assessment for high-risk processing |
| Indonesia: PP 17/2025 (PP Tunas) and Permenkomdigi 9/2026 | Service usable by Indonesian children | Minimum age stated; risk self-assessment reported to the Ministry; age verification; high-privacy defaults; no profiling of children; parent consent and parental controls; contact with strangers rated as a risk aspect ([Permenkomdigi 9/2026](https://jdih.komdigi.go.id/index.php/produk_hukum/unduhTerjemahan/id/1007/t/peraturan%2Bmenteri%2Bkomunikasi%2Bdan%2Bdigital%2Bnomor%2B9%2Btahun%2B2026)) |
| EU GDPR | Players in the EU | Blocked at launch. If the block is lifted: an EU representative first, then lawful basis; parental consent for information society services below each member state’s digital age of consent (13 to 16); rights answered within one month; breach notice to the authority within 72 hours; records of processing; representative in the EU for non-EU operators |
| UK GDPR and the Age Appropriate Design Code | Players in the UK | Blocked at launch. If the block is lifted: as GDPR with 13 as the age of consent; high-privacy defaults for under-18s; representative in the UK |
| US: COPPA (amended rule, full compliance from 22 April 2026) | US children under 13 | Verifiable parental consent before collecting personal information; separate consent before disclosing a child’s data to third parties; written security program; written retention policy in the notice ([Latham summary](https://www.lw.com/en/insights/2025/05/ftc-publishes-updates-to-coppa-rule)) |
| US: CCPA and CPRA | California players | Notice at collection; rights to know, delete, correct and opt out of sale or sharing; opt-in for sale or sharing of data of under-16s; respond within 45 days |
| Brazil: LGPD | Players in Brazil | Children’s data processed in their best interest with specific parental consent for under-12s; breach notice within 3 business days |
| Singapore: PDPA | Players in Singapore and the Singapore servers | Consent and purpose limits; breach notice to the regulator within 3 calendar days of assessing it as notifiable |
| Japan: APPI | Players in Japan | Purpose of use published; breach report without delay, final report within 30 days |
| South Korea: PIPA | Players in Korea | Legal guardian consent for under-14s; breach notice within 72 hours |
| Australia: Privacy Act | Players in Australia | Australian Privacy Principles; eligible breaches notified as soon as practicable after an assessment of up to 30 days |
| Canada: PIPEDA | Players in Canada | Meaningful consent; breach records and notice as soon as feasible |

Breach timelines are from [RecordingLaw’s 2026 comparison](https://www.recordinglaw.com/world-laws/world-data-privacy-laws/data-breach-notification-deadlines-by-country/); response times from each law’s text or the sources linked in the table.

## Personal data inventory

Inkwheel collects only what the game needs to run, keep accounts, take payments and keep players safe. It never collects precise location, contacts, photos, voice or biometric data, and never sells personal data.

| Data | Source | Purpose | Legal basis (GDPR terms) | Recipients |
|---|---|---|---|---|
| Player id, guest session token | Generated | Run the account | Contract | None |
| Display name, friend code, cosmetics, level, stats | Player and game | Show the player to others | Contract | Other players |
| Sign-in provider id and verified email | Google, Apple or Discord | Sign-in, receipts, security notices | Contract | Email provider |
| Birth month and year, age band | Player | Age rules and consent | Legal obligation | Kids Web Services (age band only) |
| Parent email | Child, for consent | Parental consent | Legal obligation | Kids Web Services |
| Country (from IP at sign-up), language, time zone | Connection and browser | Regional chat, prices, law applied, quiet hours | Contract | None |
| IP address | Connection | Security, abuse prevention, fraud checks | Legitimate interests | None |
| Race inputs, results, ratings | Game | Racing, fairness checks, replays | Contract | Other players see results |
| Chat messages | Player | Chat | Contract | Recipients of the message; moderators on report |
| Reports and sanctions | Players and moderators | Safety | Legitimate interests and legal obligation | Moderators |
| Orders: product, amount, currency, provider reference | Payment provider | Purchases, receipts, tax | Contract and legal obligation | Stripe or the portal’s payment provider |
| Push subscription | Browser | Notifications | Consent | Browser push services |
| Analytics events | Game | Improve the game, measure tuning | Legitimate interests (adults); off for children unless the consent covers it | None (self-hosted) |
| Ad interaction | Ad provider | Rewarded and interstitial ads | Consent for personalised ads; contract for non-personalised | Ad provider |
| Support and privacy requests | Player | Answer requests | Legal obligation | None |

Payment card details never reach Inkwheel’s servers; the payment provider handles them.

## Children and teens

Every player under 18 needs a parent’s consent through Kids Web Services before playing online, and players under 16 can type freely only to friends. These rules apply in every market, because they meet Indonesia’s rules (the strictest) and the children’s rules of the other markets at once.

### Age check

- **When:** right after the tutorial race, before Home, as a full-screen step that cannot be skipped. The tutorial collects nothing but a guest id.
- **What:** birth month and year, picked from two neutral lists with no default and no hint that any answer unlocks more.
- **Stored:** birth month and year (so the age band moves up on birthdays) and the derived age band: `under13`, `13to15`, `16to17`, `adult`.
- **No retries:** the answer is tied to the account and the device for 24 hours; changing it later needs a request to support with a parent’s confirmation through Kids Web Services.
- **Adults** go straight to Home.

### Parental consent through Kids Web Services

- The player under 18 enters a parent’s email address. Inkwheel passes it to Kids Web Services (KWS) and does not store it.
- KWS emails the parent, who verifies they are an adult with one of KWS’s methods; parents already verified in another KWS-powered game skip this step ([Epic Online Services](https://onlineservices.epicgames.com/en-US/news/how-kws-makes-parent-verification-easy-for-developers)).
- The parent sees what Inkwheel collects and chooses the permissions below. KWS tells Inkwheel’s server the result, and `consentStatus` becomes `granted` with the chosen permissions.
- The game moves the player from limited mode to the features their age band and permissions allow, and shows what changed.

### Limited mode before consent

While consent is pending, the player can race World Tour against bots and change cosmetics they earn there. Multiplayer, chat, friends, clans, purchases, push, email and analytics stay off, and the only data kept is the player id, age band, country and World Tour progress.

- A reminder to ask a parent shows each day; the player can resend the request once a day.
- **Parent declines:** the account and all its data are deleted within 72 hours and the game shows that a parent declined. Indonesia’s rules require deletion when a parent refuses.
- **No answer after 30 days:** the request lapses; the player can ask again.
- **Parent withdraws consent later:** online features switch off at once and the account’s personal data is deleted within 72 hours.

### Permissions the parent sets

| Permission | Covers | Default in the request |
|---|---|---|
| Play online | Multiplayer races, friends, clans, leaderboards with display name | Asked (required for online play) |
| Chat with friends | Free-text messages with accepted friends | Asked |
| Quick-chat with other players | Preset phrases in rooms, clan, regional and global channels | Asked |
| Purchases | Real-money purchases, up to the monthly limit | Asked; limit shown |
| Notifications | Browser push | Asked |
| Emails | Receipts and security emails to the linked account | Asked |

### What each age band can do

| Feature | Under 13 | 13 to 15 | 16 to 17 | Adult |
|---|---|---|---|---|
| Parent consent | Required | Required | Required | Not needed |
| Online play | With permission | With permission | With permission | Yes |
| Free-text chat with friends | With permission | With permission | Yes, on by default | Yes |
| Chat with players who are not friends (rooms, clan, regional, global) | Quick-chat only | Quick-chat only | Free text, on by default | Free text |
| Found by name in player search | No (friend code only) | No (friend code only) | Yes | Yes |
| Friend requests | By friend code only | Same | Anyone | Anyone |
| Real-money purchases | With permission, 50 USD a month | With permission, 50 USD a month | With permission, 50 USD a month | Yes |
| Pop-up offers | None | Yes | Yes | Yes |
| Ads | Non-personalised, child-directed | Non-personalised | Non-personalised | Personalised only with consent |
| Analytics | Internal operations only, no profiling | Same | Same | With consent (opt-out outside opt-in markets) |
| Marketing email | Never | Never | Never | Opt-in |

- Quick-chat presets carry no free information: fixed phrases only, so strangers cannot ask for or share personal details through them.
- Profiling of children is off for everyone under 18: shop, offers and matchmaking never use a child’s behaviour beyond skill rating.
- A player turning 16 or 18 moves to the next band automatically on the first day of their birth month; a player turning 18 no longer needs consent and is told their settings stay as they are until they change them.

## Consent, cookies and ads

Only storage the game cannot run without is used by default; everything else waits for a choice, and nothing is pre-ticked.

### Storage used

| Item | Kind | Needed to play | Default |
|---|---|---|---|
| Session cookie and IndexedDB session copy | Strictly necessary | Yes | On |
| Settings in local storage (audio, controls, language) | Strictly necessary | Yes | On |
| Service worker cache | Strictly necessary | Yes | On |
| Analytics events | Measurement | No | Internal operations only for every player under 18; for adults on with an opt-out switch in the privacy prompt and Settings |
| Ad provider storage for personalised ads | Advertising | No | Off until the player agrees; never for players under 18 |

### Privacy prompt

Shown on the first Home visit after the tutorial race, as a P0-style overlay that is not dismissed by tapping outside. Two equal buttons: Accept all, Only necessary; and a Choose link for per-purpose switches. Choices are stored server-side with the time and version of the text, and can be changed in Settings, Privacy.

### Ads

- Players under 18: non-personalised ads only, and the ad request is marked as child-directed for under-13s.
- Adults who decline personalised ads: non-personalised ads.
- Rewarded ads stay optional for everyone; under-13 players see no offers in pop-ups (see the GDD’s monetization rules).

### Global Privacy Control

A browser that sends the Global Privacy Control signal is treated as opting out of any sale or sharing of personal data for advertising, without asking.

## Processors and international transfers

All player data is stored on Inkwheel’s servers in Singapore. A few service providers process data for the operator under written terms; each is listed in the privacy policy.

| Provider | What it receives | Where | Terms needed before launch |
|---|---|---|---|
| VPS host (Singapore) | All stored data | Singapore | Data processing agreement |
| CDN | IP addresses of requests for static files | Global edge network | Data processing agreement |
| Object storage for backups (second region) | Encrypted backups | Region named in the policy | Data processing agreement; backups encrypted before upload |
| Amazon SES (Singapore region) | Email address, email content | Singapore | AWS data processing addendum |
| Stripe | Order, amount, email if the player enters it at checkout | Stripe’s regions | Stripe’s data processing agreement |
| CrazyGames and Xsolla (portal payments) | Order and portal user id | Their regions | Their developer terms |
| Google (H5 Games Ads) | Ad requests with IP and device data | Google’s regions | Google’s ads data processing terms |
| Kids Web Services | Parent email, child’s age band, consent requests | Its regions | KWS developer terms and data processing agreement |
| Google, Apple, Discord (sign-in) | Sign-in request | Their regions | Their developer terms |
| Browser push services | Push payload | Their regions | Part of the browsers’ push standard |

### Transfers

- EU and UK players are blocked, so EU and UK transfer rules do not apply. If the block is ever lifted, Standard Contractual Clauses and the UK International Data Transfer Addendum are signed with each processor first.
- From Indonesia: transfer allowed to countries with equal protection, or with appropriate safeguards, under the PDP Law’s cross-border rules; the assessment is kept on file.
- Push payloads never contain personal data beyond the notification text.

## Player rights and requests

Every player gets the same rights wherever they live, with the deadlines of the strictest law. Indonesia’s PDP Law sets 72 hours for access, correction, consent withdrawal and restriction, so those run on self-serve tools that work at once.

| Right | How the player uses it | Deadline Inkwheel meets |
|---|---|---|
| Know what is collected | Privacy policy; Settings, Privacy | Always available |
| Access and portability | Settings, Privacy, Download my data: a JSON file of all their data, ready by email link | Within 72 hours (automated job, usually minutes) |
| Correction | Name, country, language and settings editable in game; other fields by request | At once in game; requests within 72 hours |
| Withdraw consent | Settings switches for analytics, personalised ads, push, email | At once |
| Restrict or object to processing | Request to privacy@inkwheel.yudi.page | Within 72 hours |
| Deletion | Settings, Account, Delete account (30-day window, or Delete now for no window) | Within 30 days, or within 72 hours with Delete now |
| Opt out of sale or sharing | Not needed: Inkwheel does not sell or share data for cross-context advertising; GPC honoured | Not applicable |
| Parent’s rights for a child | Kids Web Services parent tools and privacy@inkwheel.yudi.page | Within 72 hours |
| Complain to a regulator | Listed in the privacy policy per market | Not applicable |

### Request process

- Requests arrive from the game’s self-serve tools or by email to privacy@inkwheel.yudi.page.
- Email requests are logged in the player’s Privacy tab in the admin panel with the time received; the 72-hour or 30-day clock starts then.
- Identity is checked by asking the requester to confirm from inside their signed-in game account (a one-time code shown in Settings, Privacy), never by asking for ID documents.
- The request is completed with the same tools players use, and the reply is sent from privacy@inkwheel.yudi.page.
- Every request and reply is kept for 3 years as proof of compliance.

The Delete now option skips the 30-day window for players who want immediate erasure; it asks for the word DELETE and a second confirmation.

## Retention schedule

Every kind of data has a set lifetime, kept short by default and longer only where a law or safety requires it. The amended COPPA rule requires this schedule to be written and published, so it is copied into the privacy policy.

| Data | Kept for | Then |
|---|---|---|
| Linked account and game progress | While the account exists | Deleted 30 days after a deletion request (or 72 hours with Delete now) |
| Guest accounts | 180 days after the last session | Deleted |
| Guest accounts orphaned by linking to an existing account | 30 days | Deleted |
| Chat messages (DM, clan, regional, global) | 90 days | Deleted |
| Room, pre-race and post-race chat | Until the room closes | Gone; copied only into a report if reported |
| Race input logs | 30 days (last 50 races per player kept for replays) | Deleted |
| Race results | While the account exists | Player id removed on deletion |
| Reports and evidence | 1 year after the report is closed | Deleted |
| Sanction records | Length of the sanction plus 1 year; permanent bans for 3 years | Deleted |
| Data needed to enforce a permanent ban against evasion (hashed sign-in id, hashed email) | 3 years | Deleted |
| Orders and ledger | 10 years, as Indonesian tax and company record rules require for transaction records | Player id replaced by a one-way hash on deletion |
| Analytics events | 13 months | Partition dropped |
| Server logs with IP addresses | 30 days | Deleted |
| Backups | 30 days | Expired; deleted accounts are not restored from backups |
| Privacy requests and replies | 3 years | Deleted |
| Children’s data | Same as above but never longer than the purpose needs; deleted at once if a parent refuses or withdraws consent | Deleted |
| Admin audit log | 3 years | Deleted |

## Security program

This section is Inkwheel’s written information security program, which the amended COPPA rule requires for children’s data and which also covers every other player’s data.

| Area | Control |
|---|---|
| Owner of the program | The operator, reviewed every 12 months and after any incident |
| Encryption in transit | TLS 1.2 or newer on every connection; HSTS on inkwheel.yudi.page |
| Encryption at rest | Full-disk encryption on the VPS; backups encrypted before upload |
| Access | Staff accounts per person, two-factor sign-in, least-privilege roles, private network for admin and databases |
| Secrets | Kept out of the repository; rotated yearly and after any staff change |
| Data minimisation | Inventory above is the complete list; new fields need an update to this spec first |
| Children’s data | Only the age band and consent status kept for children; parent email stays with Kids Web Services |
| Logging | Admin audit log; server logs without message contents or emails |
| Vulnerabilities | Dependency scanning in CI, critical fixes within 7 days, a security contact at privacy@inkwheel.yudi.page published in `/.well-known/security.txt` |
| Vendors | Every processor reviewed for security terms before use; list kept in this spec |
| Testing | Restore drill monthly; this program reviewed yearly |

## Breach response

The shortest legal clock is 72 hours (Indonesia, South Korea), with Brazil at 3 business days and Singapore at 3 calendar days after assessment, so Inkwheel works to one plan: assess within 24 hours, notify within 72 hours of becoming aware.

- **Hour 0:** whoever spots it opens an incident (see the Live-ops and admin spec runbook), revokes exposed credentials and stops the leak.
- **Within 24 hours:** decide what data, which players and which countries are affected, and whether there is a risk to players.
- **Within 72 hours:** notify the authorities that apply and affected players, by inbox and email. Notices say what happened, what data, what Inkwheel did, what players should do, and how to contact privacy@inkwheel.yudi.page.
- **Japan:** send the final report within 30 days.
- **Australia and Canada:** notify as soon as practicable or feasible once the assessment confirms a notifiable breach.
- **Record every breach**, notifiable or not, in the breach register (what, when, how many, actions), kept 3 years; Canada requires such records for 24 months.

| Market | Notify | Within |
|---|---|---|
| Indonesia | Komdigi (the PDP authority) and affected players | 72 hours |
| EU | Not applicable while EU players are blocked | 72 hours |
| UK | Not applicable while UK players are blocked | 72 hours |
| South Korea | PIPC and affected players | 72 hours |
| Brazil | ANPD and affected players | 3 business days |
| Singapore | PDPC | 3 calendar days after assessment |
| Japan | PPC | Preliminary without delay; final within 30 days |
| US (California and other states) | Affected residents, and the state attorney general where required | Most expedient time |
| Australia | OAIC and affected players | As soon as practicable |
| Canada | OPC and affected players | As soon as feasible |

## Child safety escalation

Any sign that a child is being sexually exploited or groomed, or is in danger, goes straight to the top of the moderation queue and is acted on within 1 hour during staffed hours (Monday to Friday, 09:00 to 17:00 Jakarta time), or first thing when staffed hours begin.

- **Act at once:** permanent ban of the offending account, removal of its messages from view, and a block between the accounts.
- **Preserve evidence:** the report’s evidence, the offender’s messages and account data are moved to a restricted evidence store (Owner only) and excluded from deletion jobs while the case is open.
- **Report to the authorities:**
  - Child sexual abuse material or exploitation of a child: report to the NCMEC CyberTipline for any case involving US players or US-hosted services, and to the Indonesian National Police cyber unit or the Ministry for women’s empowerment and child protection hotline for cases involving Indonesian players. Other countries: the national police or hotline listed for that country in the moderator handbook.
  - A child in immediate danger: the local emergency service for the child’s country, with the information the game holds.
- **Support the child’s account:** a safety notice in their inbox in plain language with where to get help, and their parent informed through Kids Web Services where the child is under the consent age.
- **Never** download, copy or forward abusive images outside the evidence store, and never confront the offender.

Moderators get training before they start on how to spot grooming patterns and how to handle these reports, and can step away from a case at any time.

## Assessments, filings and ratings

Four documents must exist before launch and be updated whenever a feature changes how personal data or children are handled.

| Document | Required by | Content | Owner and timing |
|---|---|---|---|
| Data protection impact assessment (DPIA) | Indonesia PDP Law and PP 17/2025 | Processing described, necessity, risks to players (chat with strangers, children, payments), measures from this spec, residual risk | Operator; before launch, then yearly |
| Child risk self-assessment | Permenkomdigi 9/2026 | Rating on the seven risk aspects (contact with strangers, harmful content, consumer exploitation, data security, addiction, psychological harm, physiological harm), minimum age, parental controls; reported to the Ministry through its Director General | Operator; before launch in Indonesia, and again within the rule’s deadlines whenever a risk rating changes |
| Records of processing | Indonesia PDP Law (recording of processing activities) | The inventory, processors and transfers in this spec, as a register | Operator; kept current |
| UK Children’s Code assessment | UK Age Appropriate Design Code | How each of the code’s standards is met (defaults, profiling off, nudges, parental controls, transparency) | Only if the UK block is lifted |

### Game rating

- Indonesia: register the game for an age rating under the Indonesia Game Rating System (IGRS) before launch in Indonesia.
- Other markets: browser games on the game’s own site need no store rating; web portals may ask for an age rating at submission, which uses the IGRS result and the content description in the GDD (cartoon racing, no violence, online interaction with other players, in-game purchases).

### Data protection officer

The PDP Law and PP 17/2025 require a data protection officer for this kind of processing. The operator, Yudi Iswandi, acts as data protection officer at launch, reachable at privacy@inkwheel.yudi.page.

## Privacy policy and in-game notices

The privacy policy lives at inkwheel.yudi.page/legal/privacy in English and Bahasa Indonesia, opens without signing in, and is linked from the boot screen, Settings and every consent prompt. A short version for children sits at the top in plain words.

### Privacy policy contents

- Who runs Inkwheel: Yudi Iswandi, an individual in Indonesia; contact privacy@inkwheel.yudi.page; data protection officer; the list of countries where Inkwheel is not offered.
- Summary for young players, in short sentences.
- What data, why, legal basis (the inventory).
- Children: age check, parental consent through Kids Web Services, what children can and cannot do, parents’ rights.
- Who receives data (the processors table) and international transfers.
- How long data is kept (the retention schedule).
- Player rights by market and how to use them, with deadlines.
- Cookies and similar storage, ads, Global Privacy Control.
- Security, and how breaches are handled.
- Market sections: California notice at collection, Brazil, Korea, Japan, Singapore, Australia, Canada, Indonesia specifics; regulator contacts.
- Changes to the policy: players told in the inbox 14 days before a change that affects them.

### Notices in the game

| Moment | Notice |
|---|---|
| First launch | One line on the boot screen: By playing you agree to the Terms; see how we use data in the Privacy Policy (both linked) |
| After the tutorial race | Privacy prompt (consent choices) |
| Age check | Why we ask, and that the answer is not shown to others |
| Account link | What the provider shares with Inkwheel |
| Chat first use | Don’t share personal details like your address, school or phone number; how to report and block |
| Push opt-in | What will be sent and how often |
| Purchase | Price, what is bought, that items are cosmetic, refund rules |
| Delete account | What is deleted, what is kept and why, the 30-day window |

### Terms of service

A separate Terms of service at /legal/terms covers eligibility and parental consent, account rules, the code of conduct with the sanction ladder in summary, virtual items (licensed, no cash value, cosmetic only), purchases and refunds by market, governing law (Indonesia, without removing consumer rights in the player’s own country), and contact.

## Pre-launch compliance checklist

Every item below must be done before the soft launch (milestone M12 in the GDD); the ones marked Indonesia must also be done before the game is offered in Indonesia.

- Privacy policy and Terms of service published in English and Bahasa Indonesia at /legal, with the retention schedule
- Kids Web Services account set up, permissions configured as in Children and teens, consent flow tested end to end with a real parent email
- Age check, limited mode and age-band feature limits tested for every band
- Country block for the EEA and UK tested from each blocked country with a VPN, and from each open country
- Privacy prompt, Settings privacy switches and Global Privacy Control handling tested
- Self-serve data export, correction, consent withdrawal and Delete now tested within 72 hours end to end
- Data processing agreements signed with the VPS host, CDN, backup storage, Amazon SES, Stripe, KWS and the ad provider
- DPIA written and signed off (Indonesia)
- Child risk self-assessment reported to the Ministry under Permenkomdigi 9/2026 (Indonesia)
- Records of processing activities written (Indonesia)
- IGRS age rating obtained (Indonesia)
- Security program reviewed, security.txt published, restore drill passed
- Breach register and breach notice templates ready for each market
- Child safety escalation contacts for the US and Indonesia confirmed and written into the moderator handbook
- Banned-word lists for names loaded in English and Bahasa Indonesia
- Review of this spec by a lawyer in Indonesia, and for the US (COPPA and California) before opening there
