# Jinn Browser Performance

| URL | Estado | Etapa | Mínimo | Mediana | Máximo | Amostras |
|---|---|---|---:|---:|---:|---:|
| `https://example.com` | cold | dns_ms | 149 | 149 | 149 | 1 |
| `https://example.com` | cold | tcp_ms | 11 | 11 | 11 | 1 |
| `https://example.com` | cold | tls_ms | 443 | 443 | 443 | 1 |
| `https://example.com` | cold | ttfb_ms | 16 | 16 | 16 | 1 |
| `https://example.com` | cold | recv_ms | 2 | 2 | 2 | 1 |
| `https://example.com` | cold | parse_ms | 1 | 1 | 1 | 1 |
| `https://example.com` | cold | layout_ms | 0 | 0 | 0 | 1 |
| `https://example.com` | cold | paint_ms | 2 | 2 | 2 | 1 |
| `https://example.com` | cold | total_ms | 673 | 673 | 673 | 1 |
| `https://example.com` | cold | bytes | 577 | 577 | 577 | 1 |
| `https://jinn-os.dev.br` | cold | dns_ms | 713 | 713 | 713 | 1 |
| `https://jinn-os.dev.br` | cold | tcp_ms | 56 | 56 | 56 | 1 |
| `https://jinn-os.dev.br` | cold | tls_ms | 229 | 229 | 229 | 1 |
| `https://jinn-os.dev.br` | cold | ttfb_ms | 26 | 26 | 26 | 1 |
| `https://jinn-os.dev.br` | cold | recv_ms | 67 | 67 | 67 | 1 |
| `https://jinn-os.dev.br` | cold | parse_ms | 75 | 75 | 75 | 1 |
| `https://jinn-os.dev.br` | cold | layout_ms | 2 | 2 | 2 | 1 |
| `https://jinn-os.dev.br` | cold | paint_ms | 3 | 3 | 3 | 1 |
| `https://jinn-os.dev.br` | cold | total_ms | 1650 | 1650 | 1650 | 1 |
| `https://jinn-os.dev.br` | cold | bytes | 62061 | 62061 | 62061 | 1 |

## Memoria

| Campo | Minimo | Mediana | Maximo |
|---|---:|---:|---:|
| session | 901904 | 901904 | 901904 |
| dom | 758864 | 758864 | 758864 |
| layout | 101728 | 101728 | 101728 |
| css | 8344 | 8344 | 8344 |
| window | 216000 | 216000 | 216000 |
| frames_used | 8520 | 8520 | 8520 |
| frames_total | 124512 | 124512 | 124512 |

## Truncamentos

| kind | limit | url |
|---|---:|---|
| node_text | 192 | `https://jinn-os.dev.br` |
