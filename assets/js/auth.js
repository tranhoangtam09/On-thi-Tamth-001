(function(){
  const cfg=window.VBI_SUPABASE_CONFIG||{};
  let client=null, user=null, profile=null, heartbeat=null, sessionToken=localStorage.getItem("vbi-device-session-token");
  const deviceLabel=()=>/iPhone|iPad|iPod/i.test(navigator.userAgent)?"iPhone/iPad":/Android/i.test(navigator.userAgent)?"Android":/Mac/i.test(navigator.userAgent)?"Mac":"Máy tính";
  const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function root(){let r=document.getElementById("vbiAuthRoot");if(!r){r=document.createElement("div");r.id="vbiAuthRoot";document.body.prepend(r)}return r}
  function message(s){const e=document.getElementById("vbiAuthError");if(e)e.textContent=s}
  function authScreen(error=""){
    clearInterval(heartbeat);root().innerHTML='<div class="vbi-auth-screen"><form class="vbi-auth-card" id="vbiLoginForm"><h1>VBI NEW PRO</h1><p>Đăng nhập bằng tài khoản được Admin cấp.</p><label>Email / Tên đăng nhập</label><input id="vbiEmail" type="email" autocomplete="username" required placeholder="Nhập email tài khoản"><label>Mật khẩu</label><input id="vbiPassword" type="password" autocomplete="current-password" required placeholder="Nhập mật khẩu"><button class="vbi-auth-primary" type="submit">Đăng nhập</button><p id="vbiAuthError" class="vbi-auth-error">'+esc(error)+'</p><small>Chưa có tài khoản? Liên hệ Admin để được cấp.</small></form></div>';
    document.getElementById("vbiLoginForm").onsubmit=async e=>{e.preventDefault();const btn=e.currentTarget.querySelector("button");btn.disabled=true;message("Đang xác thực...");const {data,error}=await client.auth.signInWithPassword({email:document.getElementById("vbiEmail").value.trim(),password:document.getElementById("vbiPassword").value});if(error){message("Đăng nhập không thành công. Kiểm tra email hoặc mật khẩu.");btn.disabled=false;return}const token=sessionToken||(crypto.randomUUID());sessionToken=token;localStorage.setItem("vbi-device-session-token",token);const {data:claim,error:claimErr}=await client.rpc("vbi_claim_device_session",{p_session_token:token,p_device_label:deviceLabel()});if(claimErr||!claim?.ok){await client.auth.signOut();message(claim?.reason==="another_device_active"?"Tài khoản đang đăng nhập trên thiết bị khác. Hãy đăng xuất thiết bị đó hoặc liên hệ Admin.":"Tài khoản đã bị khóa hoặc chưa được cấp quyền.");localStorage.removeItem("vbi-device-session-token");sessionToken=null;btn.disabled=false;return}await activate(data.user,claim);};
  }
  async function activate(u,claim){
    user=u;const {data:p}=await client.from("vbi_profiles").select("user_id,email,display_name,role,is_active").eq("user_id",u.id).maybeSingle();
    if(!p||!p.is_active){await client.auth.signOut();authScreen("Tài khoản không hoạt động.");return}
    profile=p;root().innerHTML='<div class="vbi-accountbar"><span>Đăng nhập: <b>'+esc(p.display_name||p.email)+'</b> · '+(p.role==="admin"?"Quản trị viên":"Người dùng")+'</span>'+(p.role==="admin"?'<button id="vbiAdminOpen">⚙ Quản lý User</button>':"")+'<button id="vbiLogout">Đăng xuất</button></div>';
    const adminBtn=document.getElementById("vbiAdminOpen");if(adminBtn)adminBtn.onclick=adminPanel;
    document.getElementById("vbiLogout").onclick=logout;
    clearInterval(heartbeat);heartbeat=setInterval(async()=>{const {data,error}=await client.rpc("vbi_touch_device_session",{p_session_token:sessionToken});if(error||!data?.ok){clearInterval(heartbeat);await client.auth.signOut();localStorage.removeItem("vbi-device-session-token");sessionToken=null;authScreen("Phiên đăng nhập đã hết hiệu lực hoặc tài khoản bị khóa.");}},30000);
  }
  async function logout(){clearInterval(heartbeat);if(sessionToken)await client.rpc("vbi_release_device_session",{p_session_token:sessionToken});await client.auth.signOut();localStorage.removeItem("vbi-device-session-token");sessionToken=null;user=null;profile=null;authScreen();}
  async function adminCall(body){const {data,error}=await client.functions.invoke("vbi-user-admin",{body});if(error)throw new Error(error.message||"Không gọi được chức năng quản trị.");if(data?.error)throw new Error(data.error);return data}
  async function adminPanel(){
    if(profile?.role!=="admin")return;
    root().insertAdjacentHTML("beforeend",'<div class="vbi-admin-panel"><div class="vbi-admin-wrap"><div class="vbi-admin-head"><div><h2>Quản lý tài khoản User</h2><p>Tạo tài khoản, khóa/mở khóa và theo dõi lịch sử đăng nhập.</p></div><button id="vbiAdminClose">Đóng</button></div><form id="vbiCreateUser" class="vbi-admin-form"><input id="vbiNewName" placeholder="Tên người dùng"><input id="vbiNewEmail" type="email" required placeholder="Email đăng nhập"><input id="vbiNewPass" type="password" minlength="8" required placeholder="Mật khẩu ban đầu (tối thiểu 8 ký tự)"><button type="submit">+ Tạo User</button></form><p id="vbiAdminMsg"></p><h3>Danh sách tài khoản</h3><div id="vbiUserList">Đang tải...</div><h3>Lịch sử đăng nhập gần đây</h3><div id="vbiLoginHistory">Đang tải...</div></div></div>');
    document.getElementById("vbiAdminClose").onclick=()=>document.querySelector(".vbi-admin-panel")?.remove();
    document.getElementById("vbiCreateUser").onsubmit=async e=>{e.preventDefault();const msg=document.getElementById("vbiAdminMsg");try{await adminCall({action:"create_user",display_name:document.getElementById("vbiNewName").value,email:document.getElementById("vbiNewEmail").value,password:document.getElementById("vbiNewPass").value});msg.textContent="Đã tạo tài khoản.";e.target.reset();await loadAdminData()}catch(err){msg.textContent=err.message}};
    await loadAdminData();
  }
  async function loadAdminData(){
    try{
      const [u,h]=await Promise.all([adminCall({action:"list_users"}),adminCall({action:"login_history"})]);
      document.getElementById("vbiUserList").innerHTML='<table class="vbi-admin-table"><thead><tr><th>Email / Tên</th><th>Vai trò</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>'+u.users.map(x=>'<tr><td>'+esc(x.display_name||x.email)+'<br><small>'+esc(x.email)+'</small></td><td>'+esc(x.role)+'</td><td class="'+(x.is_active?"vbi-status-on":"vbi-status-off")+'">'+(x.is_active?"Đang hoạt động":"Đã khóa")+'</td><td>'+(x.role==="admin"?"Admin":'<button data-toggle-user="'+esc(x.user_id)+'" data-active="'+(!x.is_active)+'">'+(x.is_active?"Khóa":"Mở khóa")+'</button><button data-revoke-user="'+esc(x.user_id)+'">Thu hồi phiên</button>')+'</td></tr>').join("")+'</tbody></table>';
      document.querySelectorAll("[data-toggle-user]").forEach(b=>b.onclick=async()=>{try{await adminCall({action:"set_active",user_id:b.dataset.toggleUser,is_active:b.dataset.active==="true"});await loadAdminData()}catch(e){alert(e.message)}});
      document.querySelectorAll("[data-revoke-user]").forEach(b=>b.onclick=async()=>{try{await adminCall({action:"revoke_session",user_id:b.dataset.revokeUser});alert("Đã thu hồi phiên đăng nhập.");await loadAdminData()}catch(e){alert(e.message)}});
      document.getElementById("vbiLoginHistory").innerHTML='<table class="vbi-admin-table"><thead><tr><th>Thời gian</th><th>Tài khoản</th><th>Sự kiện</th><th>Thiết bị</th></tr></thead><tbody>'+h.history.map(x=>'<tr><td>'+new Date(x.occurred_at).toLocaleString("vi-VN")+'</td><td>'+esc(x.email)+'</td><td>'+esc(({login_success:"Đăng nhập thành công",logout:"Đăng xuất",session_rejected:"Bị từ chối do thiết bị khác",account_locked:"Tài khoản bị khóa"}[x.event]||x.event))+'</td><td>'+esc(x.device_label)+'</td></tr>').join("")+'</tbody></table>';
    }catch(e){document.getElementById("vbiAdminMsg").textContent=e.message}
  }
  async function requireLogin(){
    if(!cfg.url||!cfg.anonKey||cfg.url.includes("YOUR_PROJECT")||cfg.anonKey.includes("YOUR_")){authScreen("Ứng dụng chưa được cấu hình Supabase. Admin cần hoàn tất bước cấu hình máy chủ.");return false}
    if(!window.supabase?.createClient){authScreen("Không tải được thư viện đăng nhập. Kiểm tra kết nối mạng.");return false}
    client=window.supabase.createClient(cfg.url,cfg.anonKey);
    const {data}=await client.auth.getSession();
    if(!data.session){authScreen();return await new Promise(resolve=>{const sub=client.auth.onAuthStateChange(async(event,session)=>{if(event==="SIGNED_IN"&&session){sub.data.subscription.unsubscribe();const token=sessionToken||(crypto.randomUUID());sessionToken=token;localStorage.setItem("vbi-device-session-token",token);const {data:c}=await client.rpc("vbi_claim_device_session",{p_session_token:token,p_device_label:deviceLabel()});if(c?.ok){await activate(session.user,c);resolve(true)}else{await client.auth.signOut();authScreen("Tài khoản đang hoạt động trên thiết bị khác hoặc đã bị khóa.");resolve(false)}}}).data.subscription;});}
    const token=sessionToken||(crypto.randomUUID());sessionToken=token;localStorage.setItem("vbi-device-session-token",token);
    const {data:claim,error}=await client.rpc("vbi_claim_device_session",{p_session_token:token,p_device_label:deviceLabel()});
    if(error||!claim?.ok){await client.auth.signOut();authScreen(claim?.reason==="another_device_active"?"Tài khoản đang đăng nhập trên thiết bị khác.":"Không thể xác nhận quyền truy cập.");return false}
    await activate(data.session.user,claim);return true;
  }
  window.VBIAuth={requireLogin,logout,adminPanel};
})();