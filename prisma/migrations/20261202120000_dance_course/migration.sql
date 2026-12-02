-- Tanzkurs: Anmeldung, Zahlung und Paarbildung.
-- Rein additiv: neue Tabellen, keine Änderung an bestehenden. Damit kann diese Migration
-- den laufenden Shop (Bestellungen, Ausgabe) nicht beeinflussen.

-- CreateTable
CREATE TABLE `dance_settings` (
    `id` INTEGER NOT NULL DEFAULT 1,
    `published` BOOLEAN NOT NULL DEFAULT false,
    `title` VARCHAR(120) NOT NULL DEFAULT 'Tanzkurs',
    `description` TEXT NULL,
    `priceCents` INTEGER NOT NULL DEFAULT 2000,
    `registrationStartAt` DATETIME(3) NULL,
    `registrationEndAt` DATETIME(3) NULL,
    `maxParticipants` INTEGER NULL,
    `terms` TEXT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `dance_registrations` (
    `id` VARCHAR(191) NOT NULL,
    `registrationNumber` VARCHAR(20) NOT NULL,
    `publicToken` VARCHAR(64) NOT NULL,
    `inviteToken` VARCHAR(64) NOT NULL,
    `partnerCode` VARCHAR(12) NOT NULL,
    `firstName` VARCHAR(80) NOT NULL,
    `lastName` VARCHAR(80) NOT NULL,
    `email` VARCHAR(180) NOT NULL,
    `role` ENUM('LEAD', 'FOLLOW', 'ANY') NOT NULL DEFAULT 'ANY',
    `requestedPartnerId` VARCHAR(191) NULL,
    `partnerId` VARCHAR(191) NULL,
    `pairedAt` DATETIME(3) NULL,
    `amountCents` INTEGER NOT NULL,
    `paymentStatus` ENUM('PENDING', 'PAID', 'FAILED', 'REFUNDED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `paidAt` DATETIME(3) NULL,
    `stripeCheckoutSessionId` VARCHAR(191) NULL,
    `stripePaymentIntentId` VARCHAR(191) NULL,
    `paymentAttempts` INTEGER NOT NULL DEFAULT 1,
    `confirmationEmailSentAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `dance_registrations_registrationNumber_key`(`registrationNumber`),
    UNIQUE INDEX `dance_registrations_publicToken_key`(`publicToken`),
    UNIQUE INDEX `dance_registrations_inviteToken_key`(`inviteToken`),
    UNIQUE INDEX `dance_registrations_partnerCode_key`(`partnerCode`),
    UNIQUE INDEX `dance_registrations_partnerId_key`(`partnerId`),
    UNIQUE INDEX `dance_registrations_stripeCheckoutSessionId_key`(`stripeCheckoutSessionId`),
    UNIQUE INDEX `dance_registrations_stripePaymentIntentId_key`(`stripePaymentIntentId`),
    INDEX `dance_registrations_paymentStatus_createdAt_idx`(`paymentStatus`, `createdAt`),
    INDEX `dance_registrations_lastName_firstName_idx`(`lastName`, `firstName`),
    INDEX `dance_registrations_email_idx`(`email`),
    INDEX `dance_registrations_requestedPartnerId_idx`(`requestedPartnerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `dance_registrations` ADD CONSTRAINT `dance_registrations_partnerId_fkey` FOREIGN KEY (`partnerId`) REFERENCES `dance_registrations`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dance_registrations` ADD CONSTRAINT `dance_registrations_requestedPartnerId_fkey` FOREIGN KEY (`requestedPartnerId`) REFERENCES `dance_registrations`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

