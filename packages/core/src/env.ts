import { databaseUrl } from '@inkwheel/db';

/**
 * Every setting comes from the environment, which docker compose fills from the .env file
 * (env_file). Nothing is hardcoded; required values fail fast at start-up.
 */
function req(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`Missing required environment variable ${name} (set it in .env)`);
  return v;
}
function opt(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

export const env = {
  get nodeEnv() {
    return opt('NODE_ENV', 'production');
  },
  /** https:// plus PUBLIC_HOST, the same host Caddy serves. PUBLIC_URL overrides it (local development). */
  get publicUrl() {
    return opt('PUBLIC_URL') || `https://${req('PUBLIC_HOST')}`;
  },
  /** Built from the POSTGRES_* values the database container also reads. DATABASE_URL overrides it. */
  get databaseUrl() {
    const u = databaseUrl();
    if (!u) throw new Error('Missing database settings: set POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_HOST and POSTGRES_DB in .env');
    return u;
  },
  /** Built from VALKEY_HOST and VALKEY_PASSWORD, which the Valkey container also reads. VALKEY_URL overrides it. */
  get valkeyUrl() {
    const own = opt('VALKEY_URL');
    if (own) return own;
    return `redis://:${encodeURIComponent(req('VALKEY_PASSWORD'))}@${req('VALKEY_HOST')}:${opt('VALKEY_PORT', '6379')}`;
  },
  get authSecret() {
    return req('AUTH_SECRET');
  },
  get logLevel() {
    return opt('LOG_LEVEL', 'info');
  },
  get trustProxy() {
    return opt('TRUST_PROXY', 'true') === 'true';
  },
  /**
   * The port this service listens on: its own variable (API_PORT, GAME_PORT, REALTIME_PORT) so one
   * shared .env file serves every container, else PORT.
   */
  get port() {
    const own = { api: 'API_PORT', game: 'GAME_PORT', realtime: 'REALTIME_PORT' }[process.env.SERVICE_NAME ?? ''];
    return Number((own && process.env[own]) || req('PORT'));
  },
  get countryHeader() {
    return opt('COUNTRY_HEADER');
  },
  get defaultCountry() {
    return opt('DEFAULT_COUNTRY', 'ID');
  },
  get geoipDb() {
    return opt('GEOIP_DB_PATH');
  },
  google: { get id() { return opt('GOOGLE_CLIENT_ID'); }, get secret() { return opt('GOOGLE_CLIENT_SECRET'); } },
  apple: { get id() { return opt('APPLE_CLIENT_ID'); }, get secret() { return opt('APPLE_CLIENT_SECRET'); } },
  discord: { get id() { return opt('DISCORD_CLIENT_ID'); }, get secret() { return opt('DISCORD_CLIENT_SECRET'); } },
  saweria: {
    get streamKey() { return opt('SAWERIA_STREAM_KEY'); },
    get pageUrl() { return opt('SAWERIA_PAGE_URL'); },
  },
  kws: {
    get apiUrl() { return opt('KWS_API_URL'); },
    get authUrl() { return opt('KWS_AUTH_URL', 'https://auth.kidswebservices.com/auth/realms/kws/protocol/openid-connect/token'); },
    get clientId() { return opt('KWS_CLIENT_ID'); },
    get clientSecret() { return opt('KWS_CLIENT_SECRET'); },
    get webhookSecret() { return opt('KWS_WEBHOOK_SECRET'); },
    get mock() { return opt('KWS_MOCK', 'false') === 'true'; },
  },
  email: {
    get from() { return opt('EMAIL_FROM') || `noreply@${req('PUBLIC_HOST')}`; },
    get sesRegion() { return opt('SES_REGION', 'ap-southeast-1'); },
    get sesKey() { return opt('SES_ACCESS_KEY_ID'); },
    get sesSecret() { return opt('SES_SECRET_ACCESS_KEY'); },
    get smtpUrl() { return opt('SMTP_URL'); },
    get inboundSecret() { return opt('SUPPORT_INBOUND_SECRET'); },
  },
  push: {
    get vapidPublic() { return opt('VAPID_PUBLIC_KEY'); },
    get vapidPrivate() { return opt('VAPID_PRIVATE_KEY'); },
    get subject() { return `mailto:${req('CONTACT_EMAIL')}`; },
  },
  /** Google H5 Games Ads publisher id (ca-pub-...). Empty means no ads, whatever the config says. */
  get adsenseClient() {
    return opt('ADSENSE_CLIENT_ID');
  },
  telegram: { get token() { return opt('TELEGRAM_BOT_TOKEN'); }, get chatId() { return opt('TELEGRAM_CHAT_ID'); } },
  /** Salt for the one-way hash that replaces a deleted player's id on orders and ledger. Never change it once set. */
  get playerHashSecret() {
    return opt('PLAYER_HASH_SECRET') || this.authSecret;
  },
  get exportDir() {
    return opt('EXPORT_DIR', '/data/exports');
  },
  get bootstrapOwnerEmail() {
    return opt('ADMIN_BOOTSTRAP_EMAIL');
  },
  get bootstrapOwnerPassword() {
    return opt('ADMIN_BOOTSTRAP_PASSWORD');
  },
};
