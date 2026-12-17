INSERT INTO "user" (name,email,password,"updateAt") VALUES ('Fixture','shared@example.test','unused',now());
INSERT INTO project (title,owner_id,"updatedAt") VALUES ('One',1,now()), ('Two',1,now());
INSERT INTO cashbox (title,project_id,"updatedAt") VALUES ('A',1,now()), ('B',2,now());
INSERT INTO transaction_tag (title) VALUES ('Shared'), ('Unused');
INSERT INTO "transaction" (amount,type,tag_id,author_id,cashbox_id,"createdAt")
VALUES (10,'expense',1,1,1,'2026-01-31'), (10,'income',1,1,1,'2026-02-01'), (20,'expense',1,1,2,'2026-01-01');
INSERT INTO transfer ("expenseId","cancelExpenseId","cancelAt") VALUES (1,2,'2026-02-01');
