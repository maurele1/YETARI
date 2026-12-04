-- Runs once on first start of the local database.
CREATE EXTENSION IF NOT EXISTS postgis;
-- Separate database for integration tests so they never touch dev data.
CREATE DATABASE yetari_test;
\connect yetari_test
CREATE EXTENSION IF NOT EXISTS postgis;
