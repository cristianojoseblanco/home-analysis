# Leituras que ainda não chegaram ao app.
#
# Ficam num arquivo na memória da placa, uma leitura por linha, para não se
# perderem se a internet cair ou a placa reiniciar. Quando a conexão volta, o
# ciclo manda do mais antigo para o mais novo, em lotes. Só se grava aqui
# quando um envio falha, para poupar a memória flash.

import json
import os


class Fila:
    def __init__(self, arquivo='fila.jsonl', maximo=1008):
        self.arquivo = arquivo
        self.maximo = maximo  # 1008 leituras = 7 dias, uma a cada 10 minutos
        self._recuperar()
        self.n = self._contar()

    def _recuperar(self):
        # Se a energia caiu no meio de uma regravação, sobra só o .tmp.
        tmp = self.arquivo + '.tmp'
        if not self._existe(self.arquivo) and self._existe(tmp):
            os.rename(tmp, self.arquivo)

    @staticmethod
    def _existe(caminho):
        try:
            os.stat(caminho)
            return True
        except OSError:
            return False

    def _contar(self):
        n = 0
        try:
            with open(self.arquivo) as f:
                for linha in f:
                    if linha.strip():
                        n += 1
        except OSError:
            pass
        return n

    def __len__(self):
        return self.n

    def adicionar(self, quadros):
        """Guarda leituras no fim. Devolve quantas das mais antigas foram
        descartadas por passar do máximo."""
        if not quadros:
            return 0
        with open(self.arquivo, 'a') as f:
            for q in quadros:
                f.write(json.dumps(q))
                f.write('\n')
        self.n += len(quadros)
        if self.n > self.maximo:
            excesso = self.n - self.maximo
            self.remover(excesso)
            return excesso
        return 0

    def lote(self, k):
        """As k leituras mais antigas e quantas linhas do arquivo elas ocupam
        (linhas estragadas por queda de energia entram na conta e somem)."""
        quadros = []
        linhas = 0
        try:
            with open(self.arquivo) as f:
                for linha in f:
                    linha = linha.strip()
                    if not linha:
                        continue
                    linhas += 1
                    try:
                        quadros.append(json.loads(linha))
                    except ValueError:
                        continue
                    if len(quadros) >= k:
                        break
        except OSError:
            pass
        return quadros, linhas

    def remover(self, linhas):
        """Tira as primeiras `linhas` linhas (já enviadas ou descartadas)."""
        if linhas <= 0:
            return
        tmp = self.arquivo + '.tmp'
        restantes = 0
        pulados = 0
        try:
            with open(self.arquivo) as f, open(tmp, 'w') as g:
                for linha in f:
                    if not linha.strip():
                        continue
                    if pulados < linhas:
                        pulados += 1
                        continue
                    g.write(linha if linha.endswith('\n') else linha + '\n')
                    restantes += 1
            os.remove(self.arquivo)
            os.rename(tmp, self.arquivo)
        except OSError:
            restantes = self._contar()
        self.n = restantes
        if restantes == 0:
            self.limpar()

    def limpar(self):
        for caminho in (self.arquivo, self.arquivo + '.tmp'):
            try:
                os.remove(caminho)
            except OSError:
                pass
        self.n = 0
