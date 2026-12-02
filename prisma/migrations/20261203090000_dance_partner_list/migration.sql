-- Tanzkurs: Die Rollenwahl (Führen/Folgen/Egal) entfällt, dafür gibt es eine freiwillige
-- Liste der Angemeldeten ohne Partner. Betrifft nur die Tanzkurs-Tabelle, nicht den Shop.

-- AlterTable
ALTER TABLE `dance_registrations` DROP COLUMN `role`,
    ADD COLUMN `showInPartnerList` BOOLEAN NOT NULL DEFAULT false;
