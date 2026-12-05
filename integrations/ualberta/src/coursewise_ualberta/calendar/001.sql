CREATE TABLE IF NOT EXISTS candidate (
    year TEXT NOT NULL, program_id TEXT NOT NULL, digest TEXT NOT NULL,
    extracted_at TEXT NOT NULL, document TEXT NOT NULL,
    PRIMARY KEY(year, program_id, digest)
);
CREATE TABLE IF NOT EXISTS inventory (
    year TEXT NOT NULL, program_id TEXT NOT NULL, digest TEXT, error TEXT,
    PRIMARY KEY(year, program_id)
);
CREATE TABLE IF NOT EXISTS approved (
    year TEXT NOT NULL, program_id TEXT NOT NULL, digest TEXT NOT NULL,
    approved_at TEXT NOT NULL, PRIMARY KEY(year, program_id, digest),
    FOREIGN KEY(year,program_id,digest) REFERENCES candidate(year,program_id,digest)
);
PRAGMA user_version=1;
