import { DatabaseSync } from "node:sqlite";

export const db = new DatabaseSync(":memory:");

db.exec(`
  CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, password TEXT);
  INSERT INTO users (name, email, password) VALUES
    ('Asha', 'asha@example.com', 'not-a-real-hash'),
    ('Ravi', 'ravi@example.com', 'not-a-real-hash');
`);
