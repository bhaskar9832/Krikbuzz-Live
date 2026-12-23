-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('fan', 'admin');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('UPCOMING', 'LIVE', 'INNINGS_BREAK', 'COMPLETED');

-- CreateEnum
CREATE TYPE "PredictionBucket" AS ENUM ('BUCKET_0_5', 'BUCKET_6_10', 'BUCKET_11_PLUS');

-- CreateEnum
CREATE TYPE "PredictionStatus" AS ENUM ('OPEN', 'LOCKED', 'SETTLED');

-- CreateEnum
CREATE TYPE "ModerationStatus" AS ENUM ('APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CommentaryStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'fan',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "matches" (
    "id" TEXT NOT NULL,
    "team_a" TEXT NOT NULL,
    "team_b" TEXT NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'LIVE',
    "current_innings" INTEGER NOT NULL DEFAULT 1,
    "batting_team" TEXT NOT NULL,
    "bowling_team" TEXT NOT NULL,
    "total_runs" INTEGER NOT NULL DEFAULT 0,
    "wickets" INTEGER NOT NULL DEFAULT 0,
    "legal_balls" INTEGER NOT NULL DEFAULT 0,
    "current_over" INTEGER NOT NULL DEFAULT 0,
    "current_run_rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "balls" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "over_number" INTEGER NOT NULL,
    "ball_in_over" INTEGER NOT NULL,
    "batter_id" TEXT NOT NULL,
    "bowler_id" TEXT NOT NULL,
    "batsman_runs" INTEGER NOT NULL DEFAULT 0,
    "extras" INTEGER NOT NULL DEFAULT 0,
    "extra_type" TEXT,
    "total_runs" INTEGER NOT NULL,
    "is_legal" BOOLEAN NOT NULL DEFAULT true,
    "is_wicket" BOOLEAN NOT NULL DEFAULT false,
    "dismissal_type" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "balls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "predictions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "innings" INTEGER NOT NULL,
    "over_number" INTEGER NOT NULL,
    "bucket" "PredictionBucket" NOT NULL,
    "status" "PredictionStatus" NOT NULL DEFAULT 'OPEN',
    "points_awarded" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "predictions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "over_settlements" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "innings" INTEGER NOT NULL,
    "over_number" INTEGER NOT NULL,
    "total_runs" INTEGER NOT NULL,
    "actual_bucket" "PredictionBucket" NOT NULL,
    "settled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "over_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "moderation_status" "ModerationStatus" NOT NULL DEFAULT 'APPROVED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commentaries" (
    "id" TEXT NOT NULL,
    "ball_id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "status" "CommentaryStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "commentaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMP(3),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "balls_match_id_seq_idx" ON "balls"("match_id", "seq");

-- CreateIndex
CREATE INDEX "balls_match_id_innings_over_number_idx" ON "balls"("match_id", "innings", "over_number");

-- CreateIndex
CREATE UNIQUE INDEX "balls_match_id_seq_key" ON "balls"("match_id", "seq");

-- CreateIndex
CREATE INDEX "predictions_match_id_innings_over_number_idx" ON "predictions"("match_id", "innings", "over_number");

-- CreateIndex
CREATE UNIQUE INDEX "predictions_user_id_match_id_innings_over_number_key" ON "predictions"("user_id", "match_id", "innings", "over_number");

-- CreateIndex
CREATE UNIQUE INDEX "over_settlements_match_id_innings_over_number_key" ON "over_settlements"("match_id", "innings", "over_number");

-- CreateIndex
CREATE INDEX "chat_messages_match_id_created_at_idx" ON "chat_messages"("match_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "commentaries_ball_id_key" ON "commentaries"("ball_id");

-- CreateIndex
CREATE INDEX "outbox_events_published_at_created_at_idx" ON "outbox_events"("published_at", "created_at");

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "over_settlements" ADD CONSTRAINT "over_settlements_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commentaries" ADD CONSTRAINT "commentaries_ball_id_fkey" FOREIGN KEY ("ball_id") REFERENCES "balls"("id") ON DELETE CASCADE ON UPDATE CASCADE;
