export const revision = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239'

export const packs = [
  { file: 'en-ru-uk.tzf.gz', languages: ["en","ru","uk"],
    size: 33400935, sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53' },
  { file: 'en-es-it-pt.tzf.gz', languages: ["es","it","pt"],
    size: 32201841, sha256: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20' },
  { file: 'fr-de.tzf.gz', languages: ["fr","de"],
    size: 32274593, sha256: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226' },
  { file: 'ro-sq.tzf.gz', languages: ["ro","sq"],
    size: 36809390, sha256: '3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91' },
  { file: 'ja.tzf.gz', languages: ["ja"],
    size: 38764152, sha256: 'a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7' },
  { file: 'ko.tzf.gz', languages: ["ko"],
    size: 37771646, sha256: '90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0' },
  { file: 'tr-az.tzf.gz', languages: ["tr","az"],
    size: 31313496, sha256: '8c24de3262e4615cb0734a32be7ebf9e48eaddf60d9a9bfd4f95d16bb0691a78' },
  { file: 'nl-sv-no-da-is-af.tzf.gz', languages: ["nl","sv","da","is","af"],
    size: 38278216, sha256: 'f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234' },
  { file: 'pl-cs-sk.tzf.gz', languages: ["pl","cs","sk"],
    size: 31813763, sha256: '66ecf9a7b787e9dc77e8b1eb56357e38f309101ea8c531825b34961f8da891fd' },
  { file: 'el.tzf.gz', languages: ["el"],
    size: 35845004, sha256: 'd3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361' },
  { file: 'vi.tzf.gz', languages: ["vi"],
    size: 36794068, sha256: '57435cb0ccc03aabd571b15fe550dcb5474f7abc75d4e7f541aaa7d5cf6d25fe' },
  { file: 'silero_vad.onnx.gz', languages: [],
    size: 1936861, sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13' },
]

export const detector = packs.find(pack => !pack.languages.length)

// GGUF packs contain all of a model's languages in a single download.
// 'en' selects English form handling in Tell. Parakeet v3 always detects
// speech automatically. Keep 'auto' for direct engine users.
const european = 'bg hr cs da nl en et fi fr de el hu it lv lt mt pl pt ro sk sl es sv ru uk'.split(' ')
const whisper = ('en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su').split(' ')

export const ggufPacks = [
  {
    engine: 'cohere', title: 'Cohere Nano', languages: 'en fr de it es pt el nl pl zh ja ko vi ar'.split(' '),
    repo: 'handy-computer/cohere-transcribe-2.0-nano-gguf', revision: 'e964315c3683c5c767418452ccce0819f455ac11',
    file: 'cohere-transcribe-2.0-nano-Q4_K_M.gguf', size: 334728224,
    sha256: '96685bb54510d43e6cd7c729d02931a232466721cc4de3cec5d5d4f3438bcf81'
  },
  {
    engine: 'whisper', title: 'Whisper Base', languages: whisper,
    repo: 'handy-computer/whisper-base-gguf', revision: '42fcd2077de47c36d779309e0e91b76ec620f56d',
    file: 'whisper-base-Q4_K_M.gguf', size: 58870848,
    sha256: '78bc9a8cb7e16a3354b262a4c71c0ed4892f6a66b681068f474dfada0729c0ae'
  },
  {
    engine: 'parakeet', title: 'Parakeet v3', languages: european,
    repo: 'handy-computer/parakeet-tdt-0.6b-v3-gguf', revision: 'd8d8c32cb2017c57e5307767343e97870f8a7f53',
    file: 'parakeet-tdt-0.6b-v3-Q4_K_M.gguf', size: 485425504,
    sha256: 'b68557be1e3c40207fd7c4bd9d63f1d3316b963f15325bfb0cc16a8bb0ffd181'
  },
  {
    engine: 'canary', title: 'Canary Flash', languages: ['en','de','es','fr'],
    repo: 'handy-computer/canary-180m-flash-gguf', revision: '8b01fc77ac169a0a05c5c0332bbfe54acf65c26f',
    file: 'canary-180m-flash-Q4_K_M.gguf', size: 139223840,
    sha256: '0bcbac1d05674625393ac6be663a04d34341e39ea14cd172d4cd35d958343da8'
  },
  {
    engine: 'canary-v2', title: 'Canary 1B v2', languages: european,
    repo: 'handy-computer/canary-1b-v2-gguf', revision: '692af661b140183b60e44f55ad03c59e1e77d078',
    file: 'canary-1b-v2-Q4_K_M.gguf', size: 735476448,
    sha256: '49e0a67e219bec95a254c2348460b6350e75a7ac6f93a131e48244b4c7cb53b9'
  },
  {
    engine: 'qwen', title: 'Qwen3-ASR 0.6B',
    languages: 'ar cs da de el en es fa fi fil fr hi hu id it ja ko mk ms nl pl pt ro ru sv th tr vi yue zh'.split(' '),
    repo: 'sakasegawa/Qwen3-ASR-0.6B-GGUF', revision: 'e6744a19008a6296a361d58868077101e85d210b',
    file: 'Qwen3-ASR-0.6B-Q4_K.gguf', size: 511168128,
    sha256: '981c7842de271f53684ff83362c4c9a2d84394d4d7acadabddaa1d3a7b51c0fa'
  },
]
export const allPacks = [...packs, ...ggufPacks]
export const ggufFor = engine => ggufPacks.find(pack => pack.engine === engine)
export function packFor(language, engine = 'blood') {
  if (engine === 'blood') return packs.find(p => p.languages.includes(language))
  const pack = ggufFor(engine)
  if (engine === 'parakeet' ? (language === 'en' || language === 'auto') : pack?.languages.includes(language)) return pack
}
export function modelUrl(pack) {
  const path = pack.repo ? pack.file : 'models/' + pack.file
  return 'https://huggingface.co/' + (pack.repo ?? 'TelegramMessenger/TinyASR') +
    '/resolve/' + (pack.revision ?? revision) + '/' + path
}
