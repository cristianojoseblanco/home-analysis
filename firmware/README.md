# Firmware (ESP32 · MicroPython)

Uma pasta por dispositivo (ex.: `cactos/`). Código compartilhado em `comum/`.

## Segredos
Copie `comum/secrets.example.py` para `secrets.py` **só na placa** (pelo Thonny) e preencha.
O arquivo `secrets.py` está no `.gitignore` e nunca vai para o repositório.

## Gravar na placa
1. Abrir o Thonny no notebook com o ESP32 no USB.
2. Copiar os arquivos da pasta do dispositivo + `comum/` + o seu `secrets.py`.
3. Depois da primeira gravação, as atualizações vêm por OTA (sem cabo).
