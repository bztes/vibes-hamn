CREATE TABLE `login_token` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`next` text DEFAULT '/' NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- unfinished two-factor logins and the old credentials (TOTP, recovery codes) go away
DELETE FROM `session` WHERE `stage` != 'full';--> statement-breakpoint
DELETE FROM `credential`;--> statement-breakpoint
ALTER TABLE `session` DROP COLUMN `stage`;--> statement-breakpoint
ALTER TABLE `session` DROP COLUMN `mfa_failures`;--> statement-breakpoint
ALTER TABLE `user` DROP COLUMN `password_hash`;--> statement-breakpoint
-- every user needs an email now; existing ones get a placeholder an admin replaces under Settings → Users
ALTER TABLE `user` ADD `email` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `user` SET `email` = `username` || '@localhost';--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
ALTER TABLE `session` ADD `verified_at` integer;--> statement-breakpoint
ALTER TABLE `credential` ADD `key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `credential_type_key_unique` ON `credential` (`type`,`key`);
