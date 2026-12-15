export function RolesSurface() {
  return (
    <section id="rolesPanel" className="settings-card" role="tabpanel" aria-label="@ 角色" hidden>
      <h2>@ 角色</h2>
      <form id="roleForm" className="role-form">
        <input id="roleName" className="普通输入样式 input-standard" aria-label="角色名称"
          placeholder="角色名称" maxLength={80} required />
        <button id="submitRole" type="submit">新增</button>
        <button id="cancelRole" type="button" hidden>取消</button>
      </form>
      <ul id="rolesList" aria-label="角色列表"></ul>
      <p id="roleStatus" role="status" aria-live="polite"></p>
    </section>
  );
}
