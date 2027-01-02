-- Unlink Canton, NC Meadowbrook Elementary (#258) from Greenville's West Meadowbrook Park udisc_course_id (750)
-- and remove the erroneously cloned Greenville layouts (guarded against any event reference).
UPDATE courses
   SET udisc_course_id = NULL
 WHERE id = 258
   AND udisc_course_id = '750'
   AND location LIKE '%Canton%';

DELETE FROM course_map_consensus
 WHERE layout_id IN (
   SELECT id FROM course_layouts
    WHERE course_id = 258
      AND id IN (583, 1415, 1416, 1417, 1418, 1419)
      AND id NOT IN (SELECT layout_id FROM events WHERE layout_id IS NOT NULL)
 );

DELETE FROM course_map_marks
 WHERE layout_id IN (
   SELECT id FROM course_layouts
    WHERE course_id = 258
      AND id IN (583, 1415, 1416, 1417, 1418, 1419)
      AND id NOT IN (SELECT layout_id FROM events WHERE layout_id IS NOT NULL)
 );

DELETE FROM course_layouts
 WHERE course_id = 258
   AND id IN (583, 1415, 1416, 1417, 1418, 1419)
   AND id NOT IN (SELECT layout_id FROM events WHERE layout_id IS NOT NULL);
