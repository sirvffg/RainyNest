-- 保留用户名与显示名称合并为一份名单：把旧显示名称名单并入 reservedUsernames 后清空旧字段
UPDATE "SiteSetting"
SET "reservedUsernames" = TRIM(
      COALESCE("reservedUsernames", '') ||
      CASE
        WHEN TRIM(COALESCE("reservedUsernames", '')) <> ''
          AND TRIM(COALESCE("reservedDisplayNames", '')) <> ''
        THEN char(10)
        ELSE ''
      END ||
      COALESCE("reservedDisplayNames", '')
    ),
    "reservedDisplayNames" = NULL
WHERE TRIM(COALESCE("reservedDisplayNames", '')) <> '';
