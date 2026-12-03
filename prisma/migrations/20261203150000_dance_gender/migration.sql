-- Tanzkurs: Geschlecht für die Übersicht Jungen/Mädchen. Die Partnerliste zeigt jetzt
-- automatisch alle Bezahlten ohne Partner – die Zustimmungsspalte entfällt.
-- Betrifft nur die Tanzkurs-Tabelle, nicht den Shop.

-- AlterTable
ALTER TABLE `dance_registrations` DROP COLUMN `showInPartnerList`,
    ADD COLUMN `gender` ENUM('BOY', 'GIRL', 'OTHER') NULL;
