<?php
declare(strict_types=1);
require_once __DIR__.'/../server/ai.php';

class FixtureJsonExit extends RuntimeException {}
function canvas_json(array $value,int $status=200): never
{
    throw new FixtureJsonExit((string)($value['error'] ?? ''),$status);
}
function verify(bool $condition,string $message): void
{
    if(!$condition)throw new RuntimeException($message);
}
$format=kn_ai_json_format('tags',['tags'=>kn_ai_string_array()])['format'];
verify($format['type']==='json_schema'&&$format['strict']===true,'strict response shape');
verify($format['schema']['required']===['tags']&&$format['schema']['additionalProperties']===false,'required tags only');
$envelope=static fn(string $text): array=>['status'=>'completed','output'=>[['content'=>[['type'=>'output_text','text'=>$text]]]]];
verify(kn_ai_structured_result($envelope('{"tags":["地盤改良"]}'))===['tags'=>['地盤改良']],'JSON response');
verify(kn_ai_structured_result($envelope("\x60\x60\x60json\n{\"terms\":[\"Keller\"]}\n\x60\x60\x60"))===['terms'=>['Keller']],'legacy code fence');
foreach([
    [$envelope('{"tags":['),'正しい回答形式'],
    [['status'=>'incomplete','incomplete_details'=>['reason'=>'max_output_tokens']],'出力上限'],
    [['status'=>'completed','output'=>[['content'=>[['type'=>'refusal','refusal'=>'fixture']]]]],'処理できません'],
] as [$response,$expected]){
    $rejected=false;
    try{kn_ai_structured_result($response);}catch(FixtureJsonExit $error){$rejected=$error->getCode()===502&&str_contains($error->getMessage(),$expected);}
    verify($rejected,'invalid or incomplete response must not be applied');
}
echo "AI structured response fixtures passed\n";
