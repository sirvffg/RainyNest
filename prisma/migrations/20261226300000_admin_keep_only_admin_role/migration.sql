-- 超级管理员自带全部权限，「友链管理」等附加角色对它没有意义：清掉历史上自动追加的冗余关联
DELETE FROM "UserRole"
WHERE "roleId" IN (SELECT "id" FROM "Role" WHERE "name" = 'link-owner')
  AND "userId" IN (
    SELECT ur."userId"
    FROM "UserRole" ur
    JOIN "Role" r ON r."id" = ur."roleId"
    WHERE r."name" = 'administrator'
  );
