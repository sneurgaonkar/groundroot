-- Word search. Everything here can be rebuilt from the main database.
CREATE VIRTUAL TABLE search_text USING fts5(kind UNINDEXED, ref UNINDEXED, body, tokenize = 'porter unicode61');
