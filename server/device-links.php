<?php
declare(strict_types=1);

// Optional per-account device links for ordinary deployments. Private server
// mode retains its independent, stricter enrollment policy.
const KN_LINK_COOKIE = 'kn_link_device';
const KN_LINK_LIFETIME = 365 * 24 * 60 * 60;

function kn_link_https(): bool
{
    return !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
}
function kn_link_localhost(): bool
{
    return in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true) &&
        preg_match('/^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/D', (string)($_SERVER['HTTP_HOST'] ?? '')) === 1;
}
function kn_link_has_cookie(): bool { return isset($_COOKIE[KN_LINK_COOKIE]); }
function kn_link_set_cookie(string $token, int $expiry): void
{
    setcookie(KN_LINK_COOKIE, $token, ['expires'=>$expiry, 'path'=>'/canvas/',
        'secure'=>kn_link_https(), 'httponly'=>true, 'samesite'=>'Lax']);
}
function kn_link_identity(): ?array
{
    static $checked = false, $result = null;
    if ($checked) return $result;
    $checked = true;
    $token = (string)($_COOKIE[KN_LINK_COOKIE] ?? '');
    if (!preg_match('/^[a-f0-9]{64}$/D', $token)) return null;
    try {
        $q = canvas_db()->prepare('SELECT id, owner_id, name, expires_at FROM canvas_link_devices WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?');
        $q->execute([hash('sha256', $token), canvas_now()]);
        $row = $q->fetch();
        return $result = $row ?: null;
    } catch (Throwable $error) {
        // Never fall back to a different saved account if this credential cannot be validated.
        error_log('KaeruNote device link verification unavailable');
        return null;
    }
}
function kn_link_payload(string $owner, string $id): array
{
    return ['authenticated'=>true, 'accountId'=>$owner, 'linkedDevice'=>true, 'deviceId'=>$id,
        'csrfToken'=>$_SESSION['canvas_csrf']];
}
function kn_link_add_device(PDO $db, string $owner): array
{
    $id = bin2hex(random_bytes(16));
    $token = bin2hex(random_bytes(32));
    $now = canvas_now();
    $expires = $now + KN_LINK_LIFETIME * 1000;
    $agent = (string)($_SERVER['HTTP_USER_AGENT'] ?? '');
    $name = preg_match('/Android/i', $agent) ? 'Android' : (preg_match('/iPad|iPhone|iPod/i', $agent) ? 'iPad・iPhone' : 'PC・ブラウザ');
    $db->prepare('INSERT INTO canvas_link_devices (id,owner_id,token_hash,name,created_at,expires_at) VALUES (?,?,?,?,?,?)')
        ->execute([$id,$owner,hash('sha256',$token),$name,$now,$expires]);
    return ['id'=>$id,'token'=>$token,'expires_at'=>$expires];
}
function kn_link_finish(string $owner, array $device): never
{
    // The old browser account is not merged, erased or left active in this session.
    // The durable, HttpOnly cookie selects only the explicitly linked owner.
    kn_link_set_cookie($device['token'], intdiv($device['expires_at'],1000));
    $_SESSION = [];
    session_regenerate_id(true);
    $_SESSION['canvas_csrf'] = bin2hex(random_bytes(32));
    canvas_json(kn_link_payload($owner, $device['id']));
}
function kn_link_logout(): void
{
    if (!kn_link_has_cookie()) return;
    $device=kn_link_identity();
    if ($device) canvas_db()->prepare('UPDATE canvas_link_devices SET revoked_at = ? WHERE id = ? AND owner_id = ?')
        ->execute([canvas_now(),$device['id'],$device['owner_id']]);
    kn_link_set_cookie('',time()-3600);
}
function kn_link_api(string $method): never
{
    if (kn_private_policy() !== null) canvas_json(['error'=>'個人専用サーバーでは「自分の端末」から登録してください'],403);
    if ($method !== 'GET' && $method !== 'POST') canvas_json(['error'=>'操作が不正です'],405);
    if ($method === 'POST') {
        if (!kn_link_https() && !kn_link_localhost()) canvas_json(['error'=>'HTTPSで接続してください'],400);
        if (!canvas_csrf_valid()) canvas_json(['error'=>'操作を再読み込みしてください'],403);
    }
    $body=$method==='POST'?canvas_body():[];
    $action=$body['action']??'';
    try {
        $db=canvas_db();
        if ($action==='redeem') {
            $code=is_string($body['code']??null)?strtolower(str_replace(['-',' '],'',trim($body['code']))):'';
            if (!preg_match('/^[a-f0-9]{32}$/D',$code)) canvas_json(['error'=>'連携コードが無効か期限切れです'],400);
            $hash=hash('sha256',$code);
            $db->beginTransaction();
            // Row lock and deletion make the high-entropy invitation one-use,
            // including two simultaneous attempts from independent browsers.
            $q=$db->prepare('SELECT owner_id,expires_at FROM canvas_link_invites WHERE code_hash = ? FOR UPDATE');
            $q->execute([$hash]);$invite=$q->fetch();
            if (!$invite || (int)$invite['expires_at']<=canvas_now()) {
                $db->rollBack();canvas_json(['error'=>'連携コードが無効か期限切れです'],400);
            }
            $owner=$invite['owner_id'];
            $device=kn_link_add_device($db,$owner);
            $db->prepare('DELETE FROM canvas_link_invites WHERE code_hash = ?')->execute([$hash]);
            $db->commit();
            kn_link_finish($owner,$device);
        }
        $actor=canvas_current_actor();
        if ($action==='createWorkspace') {
            if ($actor!==null) canvas_json(['error'=>'すでにサーバーの保存先に接続されています'],409);
            // Only an explicit button starts a new workspace. No name entry,
            // existing account lookup/merge or implicit registration at startup.
            $owner=bin2hex(random_bytes(16));$now=canvas_now();
            $password=password_hash(bin2hex(random_bytes(32)),PASSWORD_DEFAULT);
            $db->beginTransaction();
            $db->prepare('INSERT INTO canvas_users (id,email,password_hash,created_at) VALUES (?,?,?,?)')
                ->execute([$owner,'device+'.$owner.'@canvas.invalid',$password,$now]);
            $device=kn_link_add_device($db,$owner);
            $db->commit();
            kn_link_finish($owner,$device);
        }
        if ($actor===null) canvas_json(['error'=>'メモの保存先に接続してください'],401);
        $expected=$method==='GET'?($_SERVER['HTTP_X_KAERU_ACCOUNT']??''):($body['accountId']??'');
        if (!is_string($expected)||!hash_equals($actor,$expected)) canvas_json(['error'=>'接続先が異なります。現在の端末のデータは保持しています'],403);
        if ($method==='GET') {
            $current=kn_link_identity()['id']??null;
            $q=$db->prepare('SELECT id,name,created_at,expires_at,revoked_at FROM canvas_link_devices WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100');
            $q->execute([$actor]);$devices=[];
            foreach($q->fetchAll() as $row) $devices[]=['id'=>$row['id'],'name'=>$row['name'],'createdAt'=>(int)$row['created_at'],
                'expiresAt'=>(int)$row['expires_at'],'revokedAt'=>$row['revoked_at']===null?null:(int)$row['revoked_at'],'current'=>$row['id']===$current];
            canvas_json(['devices'=>$devices]);
        }
        if ($action==='invite') {
            $code=bin2hex(random_bytes(16));$now=canvas_now();
            $db->prepare('DELETE FROM canvas_link_invites WHERE owner_id = ? AND expires_at <= ?')->execute([$actor,$now]);
            $db->prepare('INSERT INTO canvas_link_invites (code_hash,owner_id,expires_at) VALUES (?,?,?)')
                ->execute([hash('sha256',$code),$actor,$now+15*60*1000]);
            canvas_json(['code'=>implode('-',str_split(strtoupper($code),8)),'expiresInMinutes'=>15]);
        }
        if ($action==='revoke') {
            $id=$body['id']??'';
            if (!is_string($id)||!preg_match('/^[a-f0-9]{32}$/D',$id)) canvas_json(['error'=>'端末IDが不正です'],400);
            $device=kn_link_identity();
            // Revoke other linked devices, not the UI's own active credential.
            if ($device&&$device['id']===$id) canvas_json(['error'=>'現在の端末はここから解除できません'],400);
            $q=$db->prepare('UPDATE canvas_link_devices SET revoked_at = ? WHERE id = ? AND owner_id = ? AND revoked_at IS NULL');
            $q->execute([canvas_now(),$id,$actor]);
            if (!$q->rowCount()) canvas_json(['error'=>'端末が見つかりません'],404);
            canvas_json(['revoked'=>true]);
        }
        canvas_json(['error'=>'操作が不正です'],400);
    } catch (Throwable $error) {
        if (isset($db)&&$db->inTransaction()) $db->rollBack();
        error_log('KaeruNote device link operation failed');
        canvas_json(['error'=>'端末連携を完了できません。サーバー更新と接続を確認してください'],503);
    }
}
