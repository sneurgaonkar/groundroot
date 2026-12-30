-- Which lines and quotes are in the search by meaning, and made with which version. Only IDs.
-- The index itself can't list what it holds, so this list is what makes forgetting possible.
-- A version of 0 means: may be in the index, but has to be made again or taken out.
CREATE TABLE vectors (ref TEXT PRIMARY KEY, version INTEGER NOT NULL) WITHOUT ROWID;
