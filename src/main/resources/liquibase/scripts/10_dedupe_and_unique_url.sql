-- 10_dedupe_and_unique_url.sql
-- POCH-002: повторное сохранение той же ссылки не должно создавать дубликат.
--
-- Ключ дедупликации: URL без фрагмента (#… срезается) и без хвостовых слэшей.
-- Схема, хост и query остаются как есть (регистр и query не нормализуем —
-- это разные ссылки по замыслу).
--
-- Порядок: (1) для каждой группы дубликатов метки и признак избранного
-- переносятся на самую старую строку (min id), (2) дубликаты удаляются
-- (post_label/archive_post_label у постов удаляются каскадом, их метки уже
-- перенесены), (3) создаются частичные уникальные индексы по ключу.

-- ── post: метки дубликатов → самая старая строка ──
INSERT INTO post_label (post_id, label_id)
SELECT d.keep_id, pl.label_id
FROM (
    SELECT (array_agg(id ORDER BY id))[1] AS keep_id,
           array_agg(id)                  AS dup_ids
    FROM post
    GROUP BY user_id,
             regexp_replace(regexp_replace(url, '#.*$', ''), '/+$', '')
    HAVING count(*) > 1
) d
JOIN post_label pl ON pl.post_id = ANY (d.dup_ids)
ON CONFLICT DO NOTHING;

-- ── post: избранное у группы дубликатов → на самую старую строку ──
UPDATE post p
SET is_favorite = true
FROM (
    SELECT (array_agg(id ORDER BY id))[1] AS keep_id,
           bool_or(is_favorite)           AS any_fav
    FROM post
    GROUP BY user_id,
             regexp_replace(regexp_replace(url, '#.*$', ''), '/+$', '')
    HAVING count(*) > 1
) d
WHERE p.id = d.keep_id
  AND d.any_fav
  AND NOT p.is_favorite;

-- ── post: удалить дубликаты (метки уже на keeper, каскад их снимет с дублей) ──
DELETE FROM post p
USING (
    SELECT (array_agg(id ORDER BY id))[1] AS keep_id,
           array_agg(id)                  AS dup_ids
    FROM post
    GROUP BY user_id,
             regexp_replace(regexp_replace(url, '#.*$', ''), '/+$', '')
    HAVING count(*) > 1
) d
WHERE p.id = ANY (d.dup_ids)
  AND p.id <> d.keep_id;

-- ── archive_post: те же три шага ──
INSERT INTO archive_post_label (post_id, label_id)
SELECT d.keep_id, pl.label_id
FROM (
    SELECT (array_agg(id ORDER BY id))[1] AS keep_id,
           array_agg(id)                  AS dup_ids
    FROM archive_post
    GROUP BY user_id,
             regexp_replace(regexp_replace(url, '#.*$', ''), '/+$', '')
    HAVING count(*) > 1
) d
JOIN archive_post_label pl ON pl.post_id = ANY (d.dup_ids)
ON CONFLICT DO NOTHING;

UPDATE archive_post p
SET is_favorite = true
FROM (
    SELECT (array_agg(id ORDER BY id))[1] AS keep_id,
           bool_or(is_favorite)           AS any_fav
    FROM archive_post
    GROUP BY user_id,
             regexp_replace(regexp_replace(url, '#.*$', ''), '/+$', '')
    HAVING count(*) > 1
) d
WHERE p.id = d.keep_id
  AND d.any_fav
  AND NOT p.is_favorite;

DELETE FROM archive_post p
USING (
    SELECT (array_agg(id ORDER BY id))[1] AS keep_id,
           array_agg(id)                  AS dup_ids
    FROM archive_post
    GROUP BY user_id,
             regexp_replace(regexp_replace(url, '#.*$', ''), '/+$', '')
    HAVING count(*) > 1
) d
WHERE p.id = ANY (d.dup_ids)
  AND p.id <> d.keep_id;

-- ── уникальность: (user_id, ключ дедупликации) на каждой полке ──
CREATE UNIQUE INDEX post_user_dedupe_key_uq
    ON post (user_id, (regexp_replace(regexp_replace(url, '#.*$', ''), '/+$', '')));

CREATE UNIQUE INDEX archive_post_user_dedupe_key_uq
    ON archive_post (user_id, (regexp_replace(regexp_replace(url, '#.*$', ''), '/+$', '')));
