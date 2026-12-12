-- Run once per server by a superuser, before any migration.
-- Passwords come from the caller (psql -v owner_pw=... -v app_pw=... -v report_pw=...).
--   rc_owner   owns the schema; migrations only
--   rc_app     the API; SELECT + EXECUTE, never writes a stock table directly
--   rc_report  read-only
CREATE ROLE rc_owner  LOGIN NOSUPERUSER CREATEDB PASSWORD :'owner_pw';
CREATE ROLE rc_app    LOGIN NOSUPERUSER PASSWORD :'app_pw';
CREATE ROLE rc_report LOGIN NOSUPERUSER PASSWORD :'report_pw';
CREATE DATABASE raycolors OWNER rc_owner;
