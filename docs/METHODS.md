# 산정 방법

파이프라인(`pipeline/`)이 쓰는 일반 공식과 품질 기준입니다. **이 연구에 적용한 계수, 보정값, 사상 분리 기준, 고정 R은 공개하지 않습니다.**

## 산정식

| 항목 | 식 | 연구 매개변수 |
|---|---|---|
| NDVI | (B8 − B4) / (B8 + B4) | 없음 |
| NDMI | (B8A − B11) / (B8A + B11) | 없음 |
| NBR | (B8A − B12) / (B8A + B12) | 없음 |
| 유효 픽셀 | SCL 4, 5, 7 이면서 Cloud Score+ `cs_cdf` ≥ 0.60 | 없음 |
| 유효 관측 | 유역 유효면적 70 % 이상 | 없음 |
| 기준선, 편차 | 2019–2024년 같은 달의 픽셀별 중앙값, 관측값 − 기준선 | 최소 연도 수: 비공개 |
| 보정 dNBR | NBR(산불 전) − NBR(산불 후) − offset | offset: 비공개 |
| 피해등급 | 보정 dNBR의 FIREMON 등급 | 없음 |
| C | exp(−α · NDVI / (β − NDVI)), [C_min, C_max]로 제한 | α, β, C_min, C_max: 비공개 |
| R | 영상일 이전 기간에 포함된 침식성 강우사상의 E × I30 합 | 사상 분리, 침식성 기준, 에너지식 계수, 기간: 비공개 |
| A | R × K × LS × C × P, P = 1 | 없음 |
| 누적 결손 | ∫ max(0, −ΔNDVI) dt, 전달된 결과만 표시 | 기간은 레이어에 표시 |

강우 에너지는 e = e_max · (1 − a · exp(−b · i)) 형태입니다. I30은 1분 강수에서 계산합니다. 시간 강수로는 계산할 수 없으므로 시간 강수 갱신은 강수 그래프에만 반영됩니다.

A는 면상·세류 침식에 의한 **잠재 토양유실량 추정치**이며 실측 침식량이나 토사유출량이 아닙니다. 서로 다른 시기의 R과 C를 조합한 값은 화면에 조건부 시나리오로 표시됩니다.

## 방법 버전

C 계수가 다른 결과는 방법 버전으로 구분하고 섞지 않습니다. 역할(`model_role`)은 연구에서의 우선순위, 품질 상태(`quality_status`)는 파일 검사 결과입니다. 규칙은 [DATA_CONTRACT.md](DATA_CONTRACT.md#방법-버전-v11-준비)에 있습니다.

## 설정의 세 계층

| 파일 | 내용 | 공개 |
|---|---|---|
| `config/*.json` | 식의 형태와 일반 품질 기준. 연구 매개변수는 `null` | 공개 |
| `config/demo/study.json` | 데모와 테스트용으로 지어낸 값 (`"synthetic": true`) | 공개 |
| `data_private/config/study.json` | 연구에 적용한 값 | **비공개**, Git 제외 |

비공개 설정을 만들려면 예시 파일을 복사해 값을 채웁니다.

```bash
mkdir -p data_private/config && cp config/study.example.json data_private/config/study.json
```

다른 위치에 두려면 환경변수 `STUDY_CONFIG`로 경로를 지정합니다. 이 파일은 항목별로 `config/*.json`을 덮어씁니다. 공개 정책(`publication.json`)은 덮어쓸 수 없습니다.

`verified: true`, 근거(`evidence`), 모든 매개변수가 갖춰진 방법만 실행됩니다. 하나라도 없으면 계산하지 않고 "자료 없음"으로 표시합니다. 데모 빌드는 비공개 설정을 읽지 않습니다.

production으로 내보낼 때도 매개변수는 계산에만 쓰고 결과 파일에는 적지 않습니다. 적으려면 `config/publication.json`의 `methodParameters`와 `fixedR`을 승인해야 합니다.

**주의:** 결과를 함께 공개하면 매개변수를 역산할 수 있습니다. NDVI와 C, 원시 dNBR과 보정 dNBR, R이 알려진 상태의 변동 R 결과와 고정 R 결과가 그런 조합입니다.
