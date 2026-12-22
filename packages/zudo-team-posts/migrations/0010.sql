UPDATE tp_public_site SET enabled=0,generation=generation+1 WHERE enabled=1 AND EXISTS(
 SELECT 1 FROM tp_posts p JOIN tp_versions v ON v.post=p.id AND v.version=p.published
 WHERE NOT EXISTS(SELECT 1 FROM tp_public_releases WHERE revision=v.seq))
-- next
DROP TRIGGER tp_public_expire
-- next
DROP TRIGGER tp_public_decision
-- next
DROP TABLE tp_public_releases
-- next
CREATE TRIGGER tp_public_decision AFTER INSERT ON tp_public_log
BEGIN
 SELECT RAISE(ABORT,'invalid decision') WHERE NEW.action NOT IN ('enable','disable');
 UPDATE tp_public_site SET generation=NEW.generation,enabled=NEW.action='enable';
END
