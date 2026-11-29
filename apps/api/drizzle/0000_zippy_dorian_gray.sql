CREATE TYPE "public"."share_status" AS ENUM('pending', 'active', 'burned', 'expired');--> statement-breakpoint
CREATE TABLE "shares" (
	"share_token" text PRIMARY KEY NOT NULL,
	"status" "share_status" DEFAULT 'pending' NOT NULL,
	"encrypted_metadata" text NOT NULL,
	"ciphertext_size_bytes" bigint NOT NULL,
	"burn_on_download" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"burned_at" timestamp with time zone,
	"blob_deleted_at" timestamp with time zone,
	"owner_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
