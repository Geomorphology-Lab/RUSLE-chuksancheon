# 실제 연구자료 연결

분석 환경에서 만든 세 파일을 받아 연결하는 절차입니다. 화면 코드는 고치지 않습니다.

| 파일 | 설치 위치 |
|---|---|
| `chuksancheon_web_dataset_private_v1.tar.gz` | `data_private/web_dataset/` |
| `data_contract_v1.zip` | `data_private/contract/` |
| `chuksancheon_pipeline_v1.tar.gz` | `data_private/pipeline/` (저장만 하고 실행하지 않음) |

`data_private/`는 Git에서 제외됩니다. 연구 매개변수는 `data_private/config/study.json`에 둡니다([METHODS.md](METHODS.md)). 패키지에 고정 R이 없으면 이 파일의 값을 씁니다.

## 순서

```bash
npm run data:import -- ~/Downloads/data_contract_v1.zip
```

```bash
npm run data:import -- ~/Downloads/chuksancheon_web_dataset_private_v1.tar.gz
```

```bash
npm run data:validate
```

```bash
npm run dev
```

`http://localhost:5173/RUSLE-chuksancheon/`을 열면 자동으로 실제 자료가 선택되고 상단에 PRIVATE 배너가 나옵니다. 우측 상단 전환 버튼으로 데모와 비교할 수 있습니다.

계약을 먼저 넣으면 전달된 JSON Schema로 검사합니다. 계약이 없으면 `contract/schemas/`의 **임시 스키마**를 쓰고 경고를 냅니다. 임시 스키마는 합의한 폴더 구조만 보고 만든 것이며 실제 전달본이 최종 기준입니다.

검사에 실패한 패키지는 설치되지 않고 기존 자료가 유지됩니다. 성공하면 이전 자료는 `web_dataset.previous`에 한 벌 남습니다.

## 검사 항목

- 필수 파일, JSON Schema, 중복 id, 패키지 밖을 가리키는 경로
- 값 CRS(EPSG:32652), 크기, 배열 바이트 수, NoData가 0으로 지정된 경우
- 레이어 사이의 격자 일치. 값은 재투영하거나 보간하지 않으며, 셀 단위로 어긋난 격자는 거부합니다.

## 필드 이름이 다를 때

| 다른 점 | 고칠 곳 |
|---|---|
| 필드, 변수, 등급 이름 | `src/services/contract/fields.ts` |
| 범례 형식 | `src/services/contract/legend.ts` |
| 값 파일 형식(GeoTIFF, `.npy`, `.bin`, `.gz` 지원) | `src/services/contract/values.ts` |
| 폴더와 파일 이름 | `src/services/contract/types.ts`, `scripts/data/lib.mjs` |

`tests/unit/contract.test.ts`가 합성 패키지로 이 경로 전체를 검사합니다. 실제 계약이 오면 `tests/unit/makePackage.mjs`를 그 형식에 맞춥니다.

## 비공개 보호

1. 비공개 자료를 읽는 코드는 개발 서버에만 있고 빌드에는 들어가지 않습니다.
2. 개발 서버는 localhost 접속에만 자료를 보냅니다. `vite --host`로 열어도 다른 기기에는 403을 돌려줍니다.
3. `npm run build`는 `dist`의 모든 파일을 비공개 파일과 대조하고, WF 좌표나 미생물 항목이 있으면 실패합니다.
4. `npm run test:build`는 비공개 패키지를 설치한 상태로 빌드해 `dist`에 없음을 확인하고, 일부러 유출시킨 빌드가 실패하는지도 확인합니다.

5. `npm run audit:public`은 push하기 전에 **전체 커밋 이력**의 모든 파일과 메시지를 검사합니다. 비공개 파일의 사본, 비공개 표에 있는 숫자, `data_private/config/audit.json`의 패턴, 인증정보, 내부 경로를 찾습니다.

GitHub Actions에는 `data_private/`가 없어 3번의 파일 대조는 자료가 있는 컴퓨터에서만 의미가 있습니다. CI에서는 항목 이름과 공개 승인 여부로 검사합니다.

## 공개 자료 만들기

`config/publication.json`에서 공개를 승인해야 합니다. 기본값은 모두 비공개입니다.

| 키 | 의미 |
|---|---|
| `productionApproved` | 연구자료 공개 승인. false이면 어떤 연구자료도 공개되지 않음 |
| `publishVariables` | 공개할 레이어의 `variable` 목록 |
| `publishFiles` | 공개할 시계열·통계 JSON 목록 |
| `numericValues` | 픽셀 값 파일 공개 여부. false이면 그림만 공개 |
| `methodParameters`, `fixedR` | 연구 매개변수와 고정 R 공개 여부 |

```bash
npm run data:publish -- --dry-run
```

목록을 확인한 뒤 `--dry-run` 없이 실행하면 `public/data/production/`에 승인된 파일만 복사됩니다. WF 좌표와 미생물 항목은 승인 목록에 있어도 거부됩니다.
