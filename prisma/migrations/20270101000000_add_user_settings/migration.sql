CREATE TABLE "user_settings" (
    "id" SERIAL PRIMARY KEY,
    "user_id" TEXT NOT NULL UNIQUE REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE,
    "settings" JSONB NOT NULL DEFAULT '{}'::jsonb
);
