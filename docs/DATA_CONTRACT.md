# 실제 연구자료 연결

분석 환경에서 만든 자료를 받아 연결하는 절차와, 전달된 `data_contract_v1`에 맞춘 내용입니다. 계약의 최종 기준은 전달된 JSON Schema이며, `contract/schemas/`는 그 사본에 v1.1 선택 필드를 더한 것입니다.

| 파일 | 설치 위치 |
|---|---|
| `chuksancheon_web_dataset_private_v1.tar.gz` | `data_private/web_dataset/` |
| `data_contract_v1.zip` | `data_private/contract/` |
| `chuksancheon_pipeline_v1.tar.gz` | `data_private/pipeline/` (저장만 하고 실행하지 않음) |

`data_private/`는 Git에서 제외됩니다. 연구 매개변수는 `data_private/config/study.json`에 둡니다([METHODS.md](METHODS.md)). 패키지에 고정 R이 없으면 이 파일의 값을 씁니다.

## 순서

세 압축 파일과 `SHA256SUMS`, `study.json`을 한 폴더에 두고 실행합니다.

```bash
npm run data:connect -- ~/Downloads/chuksancheon
```

```bash
npm run dev
```

`http://localhost:5173/RUSLE-chuksancheon/`을 열면 실제 자료가 자동으로 선택되고 **PRIVATE RESEARCH DATA** 배너가 나옵니다. 우측 상단에서 Demo, Public, Private을 전환합니다.

파일을 하나씩 넣을 때는 계약을 먼저 넣습니다.

```bash
npm run data:import -- ~/Downloads/data_contract_v1.zip
```

```bash
npm run data:import -- ~/Downloads/chuksancheon_web_dataset_private_v1.tar.gz
```

```bash
npm run data:validate
```

이미 있는 `study.json`은 덮어쓰지 않습니다. 검사에 실패한 패키지는 설치되지 않고 기존 자료가 유지됩니다. 성공하면 이전 자료는 `web_dataset.previous`에 한 벌 남습니다.

## 검사 항목

- 압축 파일과 패키지 안 모든 파일의 SHA-256
- 필수 파일, JSON Schema, 중복 id, 패키지 밖을 가리키는 경로
- 패키지가 선언한 레이어, 장면, 강우사상 수와 실제 수
- 장면이 가리키는 레이어의 존재, 값 CRS(EPSG:32652), NoData가 0으로 지정된 경우
- `model_role` 값, 방법 버전이 적히지 않은 C 의존 결과

실제 자료와 Rasterio를 비교하는 검사는 따로 실행합니다. Python에 `rasterio`와 `pyproj`가 있어야 합니다. 기대 개수는 `data_private/config/expected.json`에서 읽습니다.

```bash
npm run test:real
```

모든 값 레이어에서 유효, 경계, NoData 픽셀을 무작위로 뽑아 경위도로 조회한 값이 Rasterio와 같은지 봅니다. 무작위 폴리곤 통계, 유역 통계, A = R × K × LS × C × P, 지수 편차, 장면 필터, 방법 버전 분리도 확인합니다.

## 임시 규격과 실제 계약의 차이

자료를 받기 전에 만든 임시 규격과 달랐던 점입니다. 자료는 바꾸지 않고 어댑터를 고쳤습니다.

| 항목 | 임시 규격 | 실제 v1 | 처리 |
|---|---|---|---|
| 값 파일 | `.bin`, `.npy`, GeoTIFF | GeoTIFF만 | 읽기 코드를 GeoTIFF 하나로 정리, Web Worker에서 해독 |
| 자료형, NoData | float32, −9999 | float32 −9999, uint8 255, 토지피복 uint16 65535 | 파일과 `layers.json`의 선언이 다르면 오류 |
| 표 형식 | 배열 | `{ meta, data }` | 형식대로 읽고 `meta`의 설명을 표시 |
| 레이어 구분 | `static`, `dynamic` | `static`, `observation`, `period`, `climatology`와 `series_id` | 시계열과 월 기준값을 따로 취급 |
| 유역 | 값이 유역 안에만 있음 | 직사각형 격자 전체에 값 | `basin_mask`로 유역 통계를 계산하고 패키지의 `statistics_basin`을 우선 사용 |
| 장면 | 날짜별 한 목록 | 월별, 4월 상순, 신규 개별 장면 세 시계열 | 선택한 시계열만 표시, 자동 병합 없음 |
| 품질 | `pass`, `failed` | `validated`, `validated_low_coverage`, `alternative_version`과 두 유효면적 기준 | 연구 기준, 엄격 기준, 모든 관측 전환 |
| 범례 | 첫 날짜의 범례를 공유 | 날짜마다 다름 (토양유실량, 로그) | 토양유실량은 모든 날짜에 같은 고정 구간을 값으로 채색 |
| 통계 표 | 등급별 단순 값 | 등급별 `n_group`, `n_valid`, 평균, 중앙값 | 평균을 사용하고 결측은 비움 |
| 변동 R | 월 단위 12개월 합 | 관측일 직전 기간 합. 파일과 열 이름에 기간이 들어감 | 기간을 패키지에서 읽음. 코드에는 적지 않음 |
| 시나리오 | R과 C 조합 | R 종류 3 × 시점 3, 등급별 통계 | 전용 화면. 화면에서 다시 계산하지 않음 |
| 하천 | 선 | 면 | 면으로 표시 |
| 지점 | 좌표 포함 가능 | 좌표 없음, 비공개 패키지에만 있음 | 비공개 모드에서만 읽고 지도에는 표시하지 않음 |

유효 픽셀이 하나도 없는 장면은 SCL과 유효 픽셀 마스크만 제공합니다. 패키지에 그런 날짜의 편차 레이어가 빈 파일로 들어 있으면 표시하지 않고 개수만 "자료 및 방법"에 적습니다.

## 방법 버전 (v1.1 준비)

C 인자 계수가 바뀌면 달라지는 결과(C, A, 사상별 A, 비, 차이, 지속성)에만 적용합니다. NDVI, NDMI, NBR, 지형, R, K, LS는 버전과 무관합니다.

| 필드 | 뜻 |
|---|---|
| `method_version` | 분석방법 버전의 이름 |
| `model_role` | `primary`, `legacy`, `sensitivity`, `unresolved` |
| `alpha`, `beta`, `c_floor`, `c_max` | 적용한 계수. `method_parameters` 안에 두어도 됨 |

`layers.json`의 각 레이어에 적습니다. 시나리오 표는 `meta.method_version`에 적습니다. 모두 선택 필드이므로 v1 패키지도 그대로 읽습니다.

1. 패키지에 적힌 값이 먼저입니다. 없으면 `study.json`의 `method_versions`에서 레이어 id 패턴(`match`)으로 찾습니다. 둘 다 없으면 `unresolved`입니다.
2. `model_role`과 `quality_status`는 별개입니다. `alternative_version`이라는 이유로 순위를 정하지 않습니다.
3. `primary`가 정확히 하나일 때만 기본으로 선택합니다. 없거나 둘 이상이면 사용자가 고를 때까지 RUSLE 결과를 비워 둡니다.
4. 한 레이어나 시계열에는 한 버전만 들어갑니다. 같은 버전의 레이어끼리 계수나 역할이 다르면 알리고 `unresolved`로 표시합니다.
5. 토양침식 화면에서 두 버전을 같은 날짜와 같은 색상 구간으로 비교합니다.

v1.1을 받으면 `npm run data:connect`로 다시 넣습니다. 화면 코드는 고치지 않아도 됩니다.

## 고칠 곳

| 다른 점 | 파일 |
|---|---|
| 필드, 변수, 레이어 id | `src/services/contract/adapter.ts`, `types.ts` |
| 방법 버전 | `src/services/contract/methods.ts` |
| 단위, 범례 | `src/services/contract/legend.ts` |
| 값 파일 | `src/services/contract/values.ts` |
| 파일 목록과 검사 | `scripts/data/lib.mjs`, `validate.mjs` |

`tests/unit/makePackage.mjs`가 같은 형식의 합성 패키지를 만들고, 자동 테스트는 이것만 씁니다.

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
| `methodParameters`, `fixedR` | 연구 매개변수와 고정 R 공개 여부. false이면 계수, 품질 비고, 변동 R 값을 지우고, 이름에 산정 기간이 들어간 레이어는 거부 |

```bash
npm run data:publish -- --dry-run
```

목록을 확인한 뒤 `--dry-run` 없이 실행하면 `public/data/production/`에 승인된 파일만 복사됩니다. WF 좌표와 미생물 항목은 승인 목록에 있어도 거부됩니다.
