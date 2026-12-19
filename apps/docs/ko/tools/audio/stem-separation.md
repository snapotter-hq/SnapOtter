---
description: "Demucs로 곡을 보컬, 드럼, 베이스, 기타 스템으로 분리하여 ZIP 안의 개별 파일로 제공합니다."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 2edff4acb889
i18n_hash_version: 2
---

# 스템 분리 {#stem-separation}

곡을 리믹스하거나 샘플링하거나 노래를 얹을 수 있는 스템으로 분리합니다. 2스템 모드는 보컬과 나머지 전부(아카펠라와 인스트루멘탈)를 제공합니다. 4스템 모드는 드럼, 베이스, other, 보컬을 제공합니다. 분리는 Demucs로 서버에서 실행되므로 트랙이 네트워크 밖으로 나가지 않습니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

오디오 파일 하나와 선택 사항인 `settings` JSON 문자열이 포함된 multipart form data를 받습니다.

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| mode | string | 아니요 | `"two-stem"` | `two-stem`는 `vocals`와 `accompaniment`를 반환합니다. `four-stem`는 `drums`, `bass`, `other`, `vocals`를 반환합니다. |
| model | string | 아니요 | `"htdemucs"` | `htdemucs`는 표준 모델입니다. `htdemucs_ft`는 파인튜닝된 모델 네 개를 실행하며 약 네 배 더 오래 걸리지만 조금 더 깔끔하게 분리합니다. |
| outputFormat | string | 아니요 | `"mp3"` | 모든 스템의 형식: `mp3`(320 kbps), `wav`(16비트) 또는 `flac`(16비트). |

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## 응답 예시 {#example-response}

이 도구는 비동기 도구입니다. API는 즉시 `202 Accepted`를 반환합니다:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

`GET /api/v1/jobs/{jobId}/progress`의 SSE로 진행 상황을 확인합니다. 작업이 완료되면 SSE 스트림이 `downloadUrl`가 포함된 최종 결과를 전달합니다. 다운로드는 `<file>_stems.zip`라는 이름의 ZIP이며 `song_vocals.wav`, `song_drums.wav`처럼 스템마다 파일 하나가 들어 있습니다. 작업 결과에는 스템 이름이 `resultPayload.stems`에 나열됩니다.

## 참고 사항 {#notes}

- **stem-separation** 기능 번들이 설치되어 있어야 합니다. 번들을 사용할 수 없으면 코드 `FEATURE_NOT_INSTALLED`와 함께 `409`를 반환하며, 누락된 `feature`, `featureName`, `estimatedSize`도 함께 반환합니다. 번들은 약 2-3 GB이고 두 모델의 가중치를 모두 포함하므로 요청 시에는 아무것도 다운로드하지 않습니다.
- CPU에서는 분리가 느립니다. 곡 길이의 몇 배가 걸리며, `htdemucs_ft`에서는 그 약 네 배가 걸립니다. NVIDIA GPU를 쓰면 크게 빨라집니다.
- 서버가 디코딩할 수 있는 입력이면 무엇이든 사용할 수 있습니다. 분리 작업 자체는 44.1 kHz 스테레오로 실행되므로, 모노 소스는 스템마다 동일한 두 채널이 됩니다. 이후 각 스템은 소스의 샘플 레이트로 다시 리샘플링됩니다(MP3 스템은 최대 48 kHz).
- `STEM_MAX_DURATION_S`(기본값 20분)보다 긴 트랙은 `400`을 반환합니다. 모델이 트랙 전체를 메모리에 여러 배로 올려 두기 때문입니다. 컨테이너에 메모리가 충분할 때만 이 값을 올리거나, 0으로 설정해 제한을 없애세요.
- 스템에는 다른 악기의 희미한 흔적이 남을 수 있습니다. 이는 모델의 동작 방식이며 파일의 버그가 아닙니다.
- 스템 분리는 항상 로컬 AI 사이드카에서 실행되며 원격 AI 워커로 넘기지 않습니다.
