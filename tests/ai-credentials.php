<?php
declare(strict_types=1);
// Independent crypto contract test, runnable without production credentials or a database.
function canvas_config(): array { return ['auth'=>['pepper'=>str_repeat('x',64)]]; }
require dirname(__DIR__).'/server/ai.php';
function verify(bool $ok,string $message): void { if(!$ok)throw new RuntimeException($message); }
$actor=str_repeat('a',32);$other=str_repeat('b',32);
$key='sk-test-'.str_repeat('z',32);
$a=kn_ai_seal($key,$actor);$b=kn_ai_seal($key,$actor);
verify($a!==$b,'fresh nonce');
verify(!str_contains($a,$key),'no plaintext');
verify(kn_ai_unseal($a,$actor)===$key,'round trip');
foreach([[$a,$other],[substr($a,0,-1).chr(ord(substr($a,-1))^1),$actor]] as [$sealed,$owner]){
    $rejected=false;try{kn_ai_unseal($sealed,$owner);}catch(RuntimeException $e){$rejected=true;}
    verify($rejected,'cross-account or modified ciphertext must fail');
}
echo "AI credential crypto test passed\n";
