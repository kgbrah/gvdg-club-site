-- Authorized removal of stale QA Audit Temp events, Test Workday, and their orphaned member_notices.
DELETE FROM member_notices
 WHERE title LIKE 'New event: QA Audit Temp my90%'
    OR body LIKE '%Temporary QA verification%'
    OR title LIKE 'Workday: Test Workday%';

DELETE FROM club_workday_signups
 WHERE workday_id IN (SELECT id FROM club_workdays WHERE title LIKE 'Test Workday%');
DELETE FROM club_workdays WHERE title LIKE 'Test Workday%';

DELETE FROM registrations
 WHERE event_id IN (SELECT id FROM events WHERE name LIKE 'QA Audit Temp my90%');
DELETE FROM event_players
 WHERE event_id IN (SELECT id FROM events WHERE name LIKE 'QA Audit Temp my90%');
DELETE FROM event_config
 WHERE event_id IN (SELECT id FROM events WHERE name LIKE 'QA Audit Temp my90%');
DELETE FROM club_blog_posts
 WHERE event_id IN (SELECT id FROM events WHERE name LIKE 'QA Audit Temp my90%');
DELETE FROM events WHERE name LIKE 'QA Audit Temp my90%';
