CREATE TABLE verifications (
  token_hash TEXT PRIMARY KEY NOT NULL,
  challenge TEXT NOT NULL,
  expires_at INTEGER GENERATED ALWAYS AS (json_extract(challenge, '$.expiresAt')) STORED
);
CREATE INDEX verification_expiry ON verifications(expires_at);
CREATE TRIGGER expire_verifications AFTER INSERT ON verifications BEGIN
  DELETE FROM verifications WHERE expires_at <= json_extract(NEW.challenge, '$.createdAt');
END;

CREATE TABLE offering_claims (hash TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE reviews (id TEXT PRIMARY KEY NOT NULL, record TEXT NOT NULL, course TEXT NOT NULL);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
CREATE INDEX rate_limit_expiry ON rate_limits(reset_at);
CREATE TRIGGER expire_rate_limits AFTER INSERT ON rate_limits BEGIN
  DELETE FROM rate_limits WHERE reset_at <= NEW.started_at;
END;
