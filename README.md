# Chuksancheon Watershed Observatory

영덕군 축산천 유역의 산불 후 식생 회복과 토양침식을 보는 연구용 웹 GIS 대시보드입니다. Sentinel-2 L2A와 기상청 AWS 844 자료를 20 m 격자(EPSG:32652)에서 다룹니다.

> **현재 상태:** 저장소에는 가상 유역의 합성 자료(DEMO DATA)만 있습니다. 실제 연구자료는 각자의 컴퓨터에서만 연결해 봅니다. 외부 API와 자동 갱신은 연결되지 않았습니다.

공개 데모: https://geomorphology-lab.github.io/RUSLE-chuksancheon/

## 로컬 실행

Node.js 22 이상이 필요합니다.

```bash
npm install
```

```bash
npm run dev
```

`http://localhost:5173/RUSLE-chuksancheon/`을 엽니다.

| 명령 | 내용 |
|---|---|
| `npm run build` / `npm run preview` | 배포용 빌드 / 미리보기 |
| `npm run check` | 타입, 린트, 단위 테스트, 빌드, 비공개 자료 유출 테스트 |
| `npm run e2e` | Playwright 브라우저 테스트 |
| `npm run data:connect -- <폴더>` | 전달받은 파일을 한 번에 설치 |
| `npm run data:import -- <파일>` | 파일 하나 설치 |
| `npm run data:validate` | 설치된 자료 검사 |
| `npm run data:rollback` | 직전 패키지로 되돌리기. 한 번 더 실행하면 원래대로 |
| `npm run test:real` | 설치된 실제 자료를 Rasterio와 비교 |
| `npm run data:publish -- --dry-run` | 공개될 파일 미리보기 |
| `npm run audit:public` | push 전 전체 커밋 이력의 비공개 정보 검사 |

파이프라인은 Python 3.12 이상에서 실행합니다.

```bash
pip install -r requirements-dev.txt
```

```bash
python -m pytest
```

```bash
bash pipeline/demo/build.sh
```

마지막 명령은 데모 자료를 다시 만듭니다.

## 실제 연구자료 연결

전달받은 파일을 한 폴더에 두고 `npm run data:connect -- <폴더>`를 실행합니다. 자료는 Git에서 제외된 `data_private/`에 저장되고 localhost 개발 서버에서만 보입니다.

- `chuksancheon_web_dataset_private_v1_1.tar.gz`, `data_contract_v1_1.zip`, `chuksancheon_pipeline_v1_1.tar.gz`, `SHA256SUMS_v1_1`. v1 파일(`SHA256SUMS`)도 그대로 설치됩니다.
- `study.json`: 연구 매개변수와 방법 버전. 형식은 `config/study.example.json`. 있으면 `expected.json`(실제 자료 검사용 개수)과 `audit.json`(push 전 검사 패턴)도 함께

절차, 형식, 임시 규격과의 차이는 [docs/DATA_CONTRACT.md](docs/DATA_CONTRACT.md)에 있습니다.

| 모드 | 내용 |
|---|---|
| DEMO DATA | 지어낸 값. 공개 사이트의 기본 |
| PRIVATE RESEARCH DATA | 실제 자료. localhost와 연구실 내부용 사이트에서만 |
| PUBLIC DATA | 공개를 승인한 자료. 현재 없음 |

## 연구실 내부용 사이트

GitHub Pages와 이 저장소는 누구나 볼 수 있으므로 미공개 자료를 넣지 않습니다. 연구실에서 함께 보려면 켜 둘 컴퓨터 한 대에 자료를 설치하고 다음을 실행합니다. 처음 실행할 때 공용 비밀번호를 정합니다.

```bash
npm run lab
```

화면에 나온 주소(예: `http://192.168.0.10:8080/`)를 연구실의 다른 컴퓨터에서 엽니다. 비밀번호는 `npm run lab:password`로 바꿉니다.

| 선택 | 쓰임 |
|---|---|
| `-- --allow 203.0.113.0/24` | 연구실이 사설망이 아닌 주소를 쓸 때 그 범위를 허용 |
| `-- --port 9000` | 다른 포트 사용 |
| `-- --name lab.example.ac.kr` | 숫자 주소 대신 이 이름으로 접속 |
| `-- --cert <파일> --key <파일>` | HTTPS로 전송 |

**접속이 안 될 때:** 다른 컴퓨터에서 주소를 열었는데 `npm run lab` 창에 "첫 접속"이 나오지 않으면 요청이 도착하지 못한 것입니다.

1. 켜 둔 컴퓨터에서 `http://localhost:8080/`이 열리는지 확인합니다.
2. Windows라면 그 컴퓨터의 관리자 PowerShell에서 포트를 엽니다. `RemoteAddress`에는 연구실 주소 범위를 적습니다.

```powershell
New-NetFirewallRule -DisplayName "Chuksancheon lab site" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow -RemoteAddress LocalSubnet
```

3. 그래도 안 되면 두 컴퓨터가 같은 망에 있는지 확인합니다. 학교 무선망은 기기 사이의 접속을 막는 경우가 많으므로 유선이나 연구실 공유기에 함께 연결합니다.

**다른 컴퓨터에서 느릴 때:** 그 컴퓨터에서 로그인한 뒤 주소 끝에 `/check`를 붙여 엽니다(예: `http://192.168.0.10:8080/check`). 연결 속도와 그래픽 가속 여부를 재고 원인을 알려 줍니다.

- 로그인 전에는 자료와 화면을 보내지 않습니다. 허용한 망 밖의 접속은 거부합니다.
- 인증서가 없으면 비밀번호와 자료가 암호화되지 않고 전송됩니다. 믿을 수 있는 연구실 망에서만 쓰고, 공유기의 포트 개방이나 외부 터널에 연결하지 않습니다.
- 내부용 빌드는 `work/lab/`에만 만들어지며 배포되지 않습니다.

## 구조

```
src/            화면 (React, TypeScript, MapLibre, ECharts)
src/services/   자료 제공자: demo / production / private. 화면은 공통 모델만 사용
pipeline/       Python: 위성, 강수, RUSLE, 내보내기, 검증
scripts/data/   패키지 설치, 검사, 공개
scripts/lab/    연구실 내부용 서버
config/         일반 공식, 품질 기준, 공개 정책, 레이어 목록
config/demo/    데모용 합성 설정
public/data/    demo(합성)와 production(현재 비어 있음)
data_private/   비공개 연구자료와 연구 매개변수, Git 제외
```

## GitHub Pages 배포

기본 경로는 `/RUSLE-chuksancheon/`입니다. Actions에서는 저장소 이름을 따릅니다.

1. **Settings → Pages → Source**를 **GitHub Actions**로 바꿉니다.
2. **Settings → Secrets and variables → Actions → Variables**에 `ENABLE_PAGES_DEPLOY` = `true`를 추가합니다.
3. `main`에 반영하면 검사 후 배포됩니다.

승인된 production 자료가 없으면 데모가 표시됩니다. 데모도 빼려면 변수 `VITE_DATA_MODE`를 `production`으로 둡니다.

### 데모를 공개 자료로 바꾸기

연구자료 공개를 승인한 뒤에만 진행합니다.

1. `config/publication.json`에서 `productionApproved`와 공개할 변수, 계수, 값 파일 항목을 승인합니다.
2. `npm run data:publish -- --dry-run`으로 공개될 파일을 확인하고 `--dry-run` 없이 실행합니다. `public/data/production/`에 복사됩니다.
3. `npm run build`와 `npm run audit:public`을 통과시킨 뒤 `main`에 반영합니다.
4. `VITE_DATA_MODE`가 `auto`이면 공개 자료가 먼저 표시됩니다. 데모를 빼려면 `production`으로 바꿉니다.

## 자동화

두 갱신 작업은 꺼져 있습니다. 인증정보를 연결한 뒤 워크플로 파일의 `schedule` 주석을 풀고 변수를 켜야 실행됩니다. 이 저장소는 공개이므로 원자료는 별도 **비공개 저장소**에 두고 읽습니다. 그 저장소 최상위에 `source/catalog.json`과 `config/study.json`이 있어야 합니다.

| 작업 | 주기 | 켜는 변수 | 필요한 Secrets |
|---|---|---|---|
| `update-satellite.yml` | 6시간 | `ENABLE_SATELLITE_UPDATE` | `EE_SERVICE_ACCOUNT_KEY`, `EE_PROJECT` |
| `update-rainfall.yml` | 1시간 | `ENABLE_RAINFALL_UPDATE` | `KMA_API_KEY` |
| 공통 | | `PRIVATE_DATA_REPO` (owner/name) | `PRIVATE_DATA_TOKEN` |

인증정보는 GitHub Actions Secrets에만 넣습니다. `VITE_`로 시작하는 값은 공개 번들에 들어가므로 키를 넣지 않습니다.

- 새 자료가 검증을 통과해야 교체되며, 실패하면 기존 공개 자료가 유지됩니다.
- 실패 로그는 Actions artifact로 30일 보관됩니다.
- `productionApproved`가 false이면 원자료만 비공개 저장소에 쌓이고 공개되지 않습니다.
- 기상청 주소와 열 이름(`config/kma.json`)은 실제 키로 확인하지 않았습니다. 켜기 전에 한 번 요청해 확인하십시오.
- 자동 갱신은 `source/catalog.json` 형식의 원자료를 씁니다. `web_dataset` 패키지와는 별도 경로이며 합치지 않았습니다.

## 방법과 품질검증

일반 공식과 품질 기준은 [docs/METHODS.md](docs/METHODS.md)에 있습니다. 이 연구에 적용한 계수, 보정값, 고정 R은 미공개 연구이므로 저장소에 없습니다. RUSLE 결과는 잠재 토양유실량 추정치이며 실측 토사유출량이 아닙니다.

내보내기 단계에서 모든 래스터의 CRS, 해상도, 격자, NoData, 유효 픽셀, 값 범위, 단위를 검사하고 결과를 "자료 및 방법" 화면에 표시합니다. NoData는 0으로 바꾸지 않습니다. 확인되지 않은 산정식은 production에서 실행되지 않습니다.

## 완료된 기능

- 9개 화면, 영어·한국어 전환, 데스크톱·태블릿·모바일
- 지도: 레이어 45종, 시점 이동과 재생, 전후 비교, 픽셀 조회, 폴리곤 통계, 범례 필터, PNG·CSV·GeoTIFF
- R × C 시나리오 16종, 고정 R 비교, 피해등급별 통계
- 실제 계약(v1, v1.1) 연결: 시계열·유효면적 기준 전환, 레이어 정보, GeoTIFF 픽셀 조회, 시간 강수
- 방법 버전: 역할과 계수 표시, 버전별 필터, 같은 지도에서 두 버전 비교, 기존 연구 재현과 파이프라인 확장 구분
- 패키지 설치·검사·공개 명령
- 비공개 자료 유출 방지와 자동 테스트

## 아직 되지 않은 것

- 실제 자료의 공개 범위: 승인된 항목이 없습니다.
- Google Earth Engine과 기상청 API: 실제 인증정보로 실행한 적이 없습니다.
- R 자동 갱신: 1분 강수 자료원이 필요합니다.
- 누적 식생 결손의 자동 계산: 꺼져 있습니다. 패키지에 포함된 결과만 표시합니다.
- 2025-03-25는 산불 기준일입니다. 발화일이나 유역 도달일이 아닙니다.
