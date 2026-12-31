<?php
declare(strict_types=1);
require_once dirname(__DIR__, 2) . '/server/bootstrap.php';
canvas_session();
require_once dirname(__DIR__, 2) . '/server/notes.php';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$path = $_GET['path'] ?? '';
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');
if (!is_string($path)) canvas_json(['error' => '経路が不正です'], 400);
kn_private_api($path, $method);
if ($path === '/api/device-links') kn_link_api($method);

// The client can bind note requests to the account whose local data it is
// editing. Reject a cookie/session change in a different tab before any read
// or write. Existing clients and explicitly authorized shared links still work.
if (isset($_SERVER['HTTP_X_KAERU_ACCOUNT']) &&
    ($path === '/api/ai/tags' || $path === '/api/ai/search' || $path === '/api/note-workspace' || $path === '/api/notes-index' || $path === '/api/documents' || str_starts_with($path, '/api/documents/'))) {
    $expected = (string)$_SERVER['HTTP_X_KAERU_ACCOUNT'];
    $actor = canvas_current_actor();
    if ($actor === null || !hash_equals($actor, $expected)) {
        canvas_json(['error' => '接続先の利用者が変わりました。端末のデータを保持しています。オンライン接続を確認してください'], 403);
    }
}


if ($path === '/api/session') {
    if ($method === 'GET') {
        $link = kn_link_has_cookie() ? kn_link_identity() : null;
        $member = kn_link_has_cookie() ? null : canvas_current_user();
        $visitor = kn_link_has_cookie() ? null : canvas_current_visitor();
        $actor = canvas_current_actor();
        $nickname = null;
        if ($visitor !== null) {
            try {
                $db = canvas_db();
                $now = canvas_now();
                $db->prepare('UPDATE canvas_visitors SET ip_address = ?, user_agent = ?, last_seen_at = ? WHERE id = ?')
                    ->execute([canvas_client_ip(), canvas_user_agent(), $now, $visitor]);
                $q = $db->prepare('SELECT nickname FROM canvas_visitors WHERE id = ?');
                $q->execute([$visitor]);
                $nickname = $q->fetchColumn() ?: null;
            } catch (Throwable $error) {
                error_log('Canvas visitor touch error: ' . $error->getMessage());
            }
        }
        canvas_json([
            'authenticated' => $actor !== null,
            'memberAuthenticated' => $member !== null,
            'accountId' => $actor,
            'nickname' => $nickname,
            'csrfToken' => $_SESSION['canvas_csrf'],
            ...($link ? ['linkedDevice'=>true,'deviceId'=>$link['id']] : []),
        ]);
    }
    if ($method === 'DELETE') {
        if (!canvas_csrf_valid()) canvas_json(['error' => '操作を再読み込みしてください'], 403);
        kn_link_logout();
        $_SESSION = [];
        session_regenerate_id(true);
        $_SESSION['canvas_csrf'] = bin2hex(random_bytes(32));
        canvas_json(['signedOut' => true]);
    }
    canvas_json(['error' => '操作が不正です'], 405);
}

if ($path === '/api/visitor') {
    if (kn_link_has_cookie()) canvas_json(['error'=>'端末連携の保存先を使用しています。別の保存先へは端末連携から接続してください'],403);
    if ($method !== 'POST') canvas_json(['error' => '操作が不正です'], 405);
    if (!canvas_csrf_valid()) canvas_json(['error' => '操作を再読み込みしてください'], 403);
    $body = canvas_body();
    $restoreOnly = ($body['restoreOnly'] ?? false) === true;
    $nickname = trim((string)($body['nickname'] ?? ''));
    if (!$restoreOnly && ($nickname === '' || mb_strlen($nickname) > 40)) canvas_json(['error' => 'ニックネームは1～40文字で入力してください'], 400);
    $providedToken = strtolower(trim((string)($body['visitorToken'] ?? '')));
    if ($providedToken !== '' && !preg_match('/^[a-f0-9]{64}$/D', $providedToken)) $providedToken = '';

    try {
        $db = canvas_db();
        $now = canvas_now();
        $visitorId = null;
        $tokenToReturn = $providedToken;
        if ($providedToken !== '') {
            $q = $db->prepare('SELECT id FROM canvas_visitors WHERE token_hash = ?');
            $q->execute([hash('sha256', $providedToken)]);
            $found = $q->fetchColumn();
            if (is_string($found) && preg_match('/^[a-f0-9]{32}$/D', $found)) $visitorId = $found;
        }

        if ($restoreOnly) {
            if ($visitorId === null) canvas_json(['error' => '以前の利用者を確認できません'], 401);
            $q = $db->prepare('SELECT nickname FROM canvas_visitors WHERE id = ?');
            $q->execute([$visitorId]);
            $nickname = (string)$q->fetchColumn();
        }
        if ($visitorId !== null) {
            $db->prepare('UPDATE canvas_visitors SET nickname = ?, ip_address = ?, user_agent = ?, '
                . 'visit_count = visit_count + 1, last_seen_at = ? WHERE id = ?')
                ->execute([$nickname, canvas_client_ip(), canvas_user_agent(), $now, $visitorId]);
        } else {
            $visitorId = bin2hex(random_bytes(16));
            $tokenToReturn = bin2hex(random_bytes(32));
            $shadowEmail = 'visitor+' . $visitorId . '@canvas.invalid';
            $shadowPassword = password_hash(bin2hex(random_bytes(32)), PASSWORD_DEFAULT);
            if (!is_string($shadowPassword)) throw new RuntimeException('visitor password hash failed');
            $db->beginTransaction();
            try {
                $db->prepare('INSERT INTO canvas_users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
                    ->execute([$visitorId, $shadowEmail, $shadowPassword, $now]);
                $db->prepare('INSERT INTO canvas_visitors '
                    . '(id, nickname, token_hash, ip_address, user_agent, visit_count, created_at, last_seen_at) '
                    . 'VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
                    ->execute([$visitorId, $nickname, hash('sha256', $tokenToReturn), canvas_client_ip(), canvas_user_agent(), $now, $now]);
                $db->commit();
            } catch (Throwable $error) {
                if ($db->inTransaction()) $db->rollBack();
                throw $error;
            }
        }

        session_regenerate_id(true);
        $_SESSION['canvas_visitor_id'] = $visitorId;
        $_SESSION['canvas_csrf'] = bin2hex(random_bytes(32));
        canvas_json([
            'authenticated' => true,
            'memberAuthenticated' => false,
            'accountId' => $visitorId,
            'nickname' => $nickname,
            'visitorToken' => $tokenToReturn,
            'csrfToken' => $_SESSION['canvas_csrf'],
        ], 201);
    } catch (Throwable $error) {
        error_log('Canvas visitor registration error: ' . $error->getMessage());
        canvas_json(['error' => '利用者情報を保存できません'], 503);
    }
}

if ($path === '/api/next-title') {
    if ($method !== 'GET') canvas_json(['error' => '操作が不正です'], 405);
    $actor = canvas_current_actor();
    if (!$actor) canvas_json(['error' => '利用者情報を入力してください'], 401);
    try {
        $q = canvas_db()->prepare("SELECT title FROM canvas_documents WHERE owner_id = ? AND title LIKE '新規キャンパス%' LIMIT 1000");
        $q->execute([$actor]);
        $max = 0;
        foreach ($q->fetchAll(PDO::FETCH_COLUMN) as $title) {
            if (is_string($title) && preg_match('/^新規キャンパス([0-9]+)$/u', $title, $m)) $max = max($max, (int)$m[1]);
        }
        canvas_json(['number' => $max + 1, 'title' => '新規キャンパス' . ($max + 1)]);
    } catch (Throwable $error) {
        error_log('Canvas next title error: ' . $error->getMessage());
        canvas_json(['error' => '作品名を準備できません'], 503);
    }
}

if ($path === '/api/ai' || str_starts_with($path, '/api/ai/')) {
    $actor=canvas_current_actor();
    if (!$actor) canvas_json(['error'=>'ログインが必要です'],401);
    require_once dirname(__DIR__,2).'/server/ai.php';
    try {
        if ($path === '/api/ai' && $method==='GET') canvas_json(kn_ai_status(canvas_db(),$actor));
        if (!str_starts_with($path,'/api/ai/') || $method!=='POST') canvas_json(['error'=>'操作が不正です'],405);
        kn_ai_action(canvas_db(),$actor,substr($path,8));
    } catch (Throwable $error) {
        // Never log exception details or request bodies on credential endpoints.
        $dbCode=$error instanceof PDOException?(int)($error->errorInfo[1] ?? 0):0;
        error_log('KaeruNote AI operation failed; DB code '.$dbCode);
        $message=match($dbCode){
            1146=>'APIキー保存用のDBテーブルがありません。サーバーの更新を実行してください',
            1142,1143=>'APIキー保存用DBのアクセス権限を確認してください',
            1452=>'利用者の登録情報とDBが一致していません。サーバー設定を確認してください',
            default=>'AI設定の保存・読み込みに失敗しました。DB更新・サーバー設定を確認してください',
        };
        canvas_json(['error'=>$message],503);
    }
}
if ($path === '/api/note-workspace') {
    $actor = canvas_current_actor();
    if (!$actor) canvas_json(['error' => '利用者情報を入力してください'], 401);
    if ($method !== 'GET' && !canvas_csrf_valid()) canvas_json(['error' => '操作を再読み込みしてください'], 403);
    try { canvas_note_workspace(canvas_db(), $actor, $method); }
    catch (Throwable $error) { error_log('Canvas workspace: ' . $error->getMessage()); canvas_json(['error' => 'カテゴリを読み込めません。最新版をデプロイしてDBスキーマを更新してください'], 503); }
}

if ($path === '/api/notes-index') {
    if ($method !== 'GET') canvas_json(['error' => '操作が不正です'], 405);
    $actor = canvas_current_actor();
    if (!$actor) canvas_json(['error' => '利用者情報を入力してください'], 401);
    try { canvas_json(canvas_notes_index(canvas_db(), $actor)); }
    catch (Throwable $error) { error_log('Canvas index: ' . $error->getMessage()); canvas_json(['error' => 'メモ一覧を取得できません'], 503); }
}

if (!preg_match('~^/api/documents(?:/([a-f0-9]{32}))?(?:/(share|images|files)(?:/([a-f0-9]{32}))?)?$~D', $path, $match)) {
    canvas_json(['error' => '操作が見つかりません'], 404);
}
if (!in_array($method, ['GET', 'HEAD'], true) && !canvas_csrf_valid()) {
    canvas_json(['error' => '操作を再読み込みしてください'], 403);
}

try {
    $db = canvas_db();
    $actor = canvas_current_actor();
    $id = $match[1] ?? '';
    $operation = $match[2] ?? '';
    $imageId = $match[3] ?? '';

    if ($id === '') {
        if (!$actor) canvas_json(['error' => '利用者情報を入力してください'], 401);
        if ($method === 'GET') {
            $query = $db->prepare('SELECT id, title, revision, updated_at FROM canvas_documents WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100');
            $query->execute([$actor]);
            canvas_json(['documents' => $query->fetchAll(), 'accountId' => $actor]);
        }
        if ($method !== 'POST') canvas_json(['error' => '操作が不正です'], 405);
        $body = canvas_body();
        $content = $body['content'] ?? [
            'version' => 1, 'items' => [],
            'layers' => [['id' => bin2hex(random_bytes(16)), 'name' => 'レイヤー 1', 'visible' => true, 'locked' => false]],
            'grid' => 'square', 'snap' => true,
        ];
        if (!canvas_valid_content($content)) canvas_json(['error' => '作品の形式が不正です'], 400);
        $json = json_encode($content, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        if ($json === false || strlen($json) > 8000000) canvas_json(['error' => '作品が大きすぎます'], 413);
        // An offline-created note carries a random stable ID. If a successful
        // response was lost, repeating the same create must not duplicate it.
        $clientId = $body['clientId'] ?? null;
        if ($clientId !== null && (!is_string($clientId) || !preg_match('/^[a-f0-9]{32}$/D', $clientId))) {
            canvas_json(['error' => 'メモIDが不正です'], 400);
        }
        $id = $clientId ?? bin2hex(random_bytes(16));
        $now = canvas_now();
        $title = canvas_title($body['title'] ?? null);
        try {
            $db->prepare('INSERT INTO canvas_documents (id, owner_id, title, content_json, revision, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
                ->execute([$id, $actor, $title, $json, $now, $now]);
        } catch (PDOException $error) {
            if ($clientId === null || (int)($error->errorInfo[1] ?? 0) !== 1062) throw $error;
            $query = $db->prepare('SELECT title, revision, updated_at, content_json FROM canvas_documents WHERE id = ? AND owner_id = ?');
            $query->execute([$id, $actor]);
            $created = $query->fetch();
            if ($created && $created['title'] === $title && $created['content_json'] === $json) {
                canvas_json(['id' => $id, 'title' => $title, 'revision' => (int)$created['revision'], 'updated_at' => (int)$created['updated_at'], 'content' => $content]);
            }
            canvas_json(['error' => '先に保存されたメモと内容が異なります。端末の内容は保持しています'], 409);
        }
        canvas_json(['id' => $id, 'title' => $title, 'revision' => 1, 'updated_at' => $now, 'content' => $content], 201);
    }

    $query = $db->prepare('SELECT id, owner_id, title, content_json, revision, share_hash, updated_at FROM canvas_documents WHERE id = ?');
    $query->execute([$id]);
    $doc = $query->fetch();
    if (!$doc) canvas_json(['error' => 'この作品を開く権限がありません'], 403);
    $owner = $actor && hash_equals($doc['owner_id'], $actor);
    $token = (string)($_SERVER['HTTP_X_SHARE_TOKEN'] ?? '');
    $shareHash = is_string($doc['share_hash']) ? $doc['share_hash'] : '';
    $guest = kn_private_policy() === null && !$owner && preg_match('/^[a-f0-9]{64}$/D', $token) &&
        $shareHash !== '' && hash_equals($shareHash, hash('sha256', $token));
    // The guest's first authenticated document GET enables session-scoped access
    // for embedded SVG/HTML images and attachments (which cannot send custom headers).
    // The session grant is always checked against the live hash, so revocation works.
    if (kn_private_policy() === null && !$owner && !$guest && $method === 'GET' && in_array($operation, ['images','files'], true)) {
        $grant = $_SESSION['canvas_shared_resource_grants'][$id] ?? '';
        $guest = $shareHash !== '' && is_string($grant) && hash_equals($shareHash, $grant);
    }
    if (!$owner && $guest && $token !== '' && $method === 'GET') {
        $_SESSION['canvas_shared_resource_grants'][$id] = $shareHash;
    }
    if (!$owner && !$guest) canvas_json(['error' => 'この作品を開く権限がありません'], 403);

    if ($operation === 'files') {
        if (!$owner && !$guest) canvas_json(['error' => '添付を開く権限がありません'], 403);
        canvas_note_file($id, $imageId, $method);
    }

    if ($operation === 'share') {
        if (!$owner) canvas_json(['error' => '権限がありません'], 403);
        if ($method === 'GET') canvas_json(['enabled' => !empty($doc['share_hash']), 'canEdit' => true]);
        if ($method !== 'POST') canvas_json(['error' => '操作が不正です'], 405);
        $action = canvas_body()['action'] ?? '';
        if ($action === 'revoke') {
            $db->prepare('UPDATE canvas_documents SET share_hash = NULL WHERE id = ?')->execute([$id]);
            canvas_json(['revoked' => true]);
        }
        if ($action !== 'create') canvas_json(['error' => '操作が不正です'], 400);
        $secret = bin2hex(random_bytes(32));
        $db->prepare('UPDATE canvas_documents SET share_hash = ? WHERE id = ?')->execute([hash('sha256', $secret), $id]);
        canvas_json(['token' => $secret]);
    }

    if ($operation === 'images') {
        if ($imageId !== '') {
            if ($method !== 'GET') canvas_json(['error' => '操作が不正です'], 405);
            $query = $db->prepare('SELECT content_type, image_blob FROM canvas_images WHERE document_id = ? AND id = ?');
            $query->execute([$id, $imageId]);
            $image = $query->fetch();
            if (!$image) canvas_json(['error' => '画像が見つかりません'], 404);
            header('Content-Type: ' . $image['content_type']);
            header('Cache-Control: private, no-store');
            echo $image['image_blob'];
            exit;
        }
        if ($method !== 'POST') canvas_json(['error' => '操作が不正です'], 405);
        $file = $_FILES['file'] ?? null;
        if (!is_array($file) || ($file['error'] ?? -1) !== UPLOAD_ERR_OK ||
            !isset($file['size'], $file['tmp_name']) || $file['size'] < 1 || $file['size'] > 10000000 ||
            !is_uploaded_file($file['tmp_name'])) canvas_json(['error' => '10MB以下の画像を選んでください'], 400);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
        if (!in_array($mime, ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], true) ||
            getimagesize($file['tmp_name']) === false) canvas_json(['error' => '画像形式が不正です'], 400);
        $binary = file_get_contents($file['tmp_name']);
        if ($binary === false) canvas_json(['error' => '画像を読めません'], 400);
        $imageId = bin2hex(random_bytes(16));
        $db->prepare('INSERT INTO canvas_images (id, document_id, content_type, image_blob, created_at) VALUES (?, ?, ?, ?, ?)')
            ->execute([$imageId, $id, $mime, $binary, canvas_now()]);
        canvas_json(['imageId' => $imageId], 201);
    }

    if ($method === 'GET') {
        if ((string)($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === (string)$doc['revision']) {
            http_response_code(304);
            exit;
        }
        header('ETag: ' . $doc['revision']);
        canvas_json(['id' => $id, 'title' => $doc['title'], 'revision' => (int)$doc['revision'],
            'updated_at' => (int)$doc['updated_at'],
            'content' => json_decode($doc['content_json'], true), 'owner' => (bool)$owner]);
    }
    if ($method === 'DELETE') {
        if (!$owner) canvas_json(['error' => '権限がありません'], 403);
        $db->prepare('DELETE FROM canvas_documents WHERE id = ? AND owner_id = ?')->execute([$id, $actor]);
        canvas_json(['deleted' => true]);
    }
    if ($method !== 'PUT') canvas_json(['error' => '操作が不正です'], 405);
    $body = canvas_body();
    if (!is_int($body['revision'] ?? null) || !canvas_valid_content($body['content'] ?? null)) {
        canvas_json(['error' => '保存データが不正です'], 400);
    }
    $json = json_encode($body['content'], JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($json === false || strlen($json) > 8000000) canvas_json(['error' => '作品が大きすぎます'], 413);
    $title = canvas_title($body['title'] ?? null);
    $now = canvas_now();
    // Validate a guest's token again during the write, including after a revoke.
    $sql = 'UPDATE canvas_documents SET title = ?, content_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?';
    $params = [$title, $json, $now, $id, $body['revision']];
    if (!$owner) {
        $sql .= ' AND share_hash = ?';
        $params[] = hash('sha256', $token);
    }
    $update = $db->prepare($sql);
    $update->execute($params);
    if ($update->rowCount() !== 1) canvas_json(['error' => 'ほかの端末の変更が先に保存されました'], 409);
    canvas_json(['id' => $id, 'title' => $title, 'revision' => $body['revision'] + 1, 'updated_at' => $now]);
} catch (Throwable $error) {
    error_log('Canvas storage error: ' . $error->getMessage());
    canvas_json(['error' => '保存先に接続できません。端末の作品は保持されます'], 503);
}
