-- Copies of the CRM texts in activity_text, for the word search in Ask. `ref` is
-- the row there. What is shown always comes from the main database.
CREATE VIRTUAL TABLE activity_search USING fts5(ref UNINDEXED, body, tokenize = 'porter unicode61');
