<?php
declare(strict_types=1);
// Test-only HTTP fixture; never contacts OpenAI or a production account.
require_once __DIR__.'/../server/ai.php';
function canvas_json(array $value,int $status=200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($value,JSON_UNESCAPED_UNICODE|JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}
if($_SERVER['REQUEST_METHOD']==='GET')canvas_json(['ready'=>true]);
session_start();
$body=kn_ai_read_body();
session_write_close();
canvas_json(['body'=>$body]);
