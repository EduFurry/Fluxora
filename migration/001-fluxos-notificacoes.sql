-- Fluxos entre entidades, notificações e o controle das migrações.
-- Só cria tabelas: nada que já existe é alterado ou apagado. Pode rodar mais de uma vez.

CREATE TABLE IF NOT EXISTS `migracao` (
  `nome` VARCHAR(150) NOT NULL,
  `aplicada_em` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`nome`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `fluxo` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `Entidade_origem_id` BIGINT NOT NULL,
  `Entidade_destino_id` BIGINT NOT NULL,
  `gatilho` VARCHAR(20) NOT NULL,
  `configuracao` LONGTEXT NOT NULL,
  `criado_em` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `uk_fluxo` (`Entidade_origem_id`, `Entidade_destino_id`),
  INDEX `idx_fluxo_destino` (`Entidade_destino_id`),
  CONSTRAINT `fk_fluxo_origem` FOREIGN KEY (`Entidade_origem_id`) REFERENCES `entidade` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_fluxo_destino` FOREIGN KEY (`Entidade_destino_id`) REFERENCES `entidade` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `fluxo_registro` (
  `Fluxo_id` BIGINT NOT NULL,
  `Registro_origem_id` BIGINT NOT NULL,
  `Registro_destino_id` BIGINT NOT NULL,
  `alterado` BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (`Fluxo_id`, `Registro_origem_id`),
  UNIQUE INDEX `uk_fluxo_registro_destino` (`Registro_destino_id`),
  INDEX `idx_fluxo_registro_origem` (`Registro_origem_id`),
  CONSTRAINT `fk_fluxo_registro_fluxo` FOREIGN KEY (`Fluxo_id`) REFERENCES `fluxo` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_fluxo_registro_origem` FOREIGN KEY (`Registro_origem_id`) REFERENCES `registro` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_fluxo_registro_destino` FOREIGN KEY (`Registro_destino_id`) REFERENCES `registro` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `regra_notificacao` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `Entidade_id` BIGINT NOT NULL,
  `evento` VARCHAR(20) NOT NULL,
  `categoria` VARCHAR(20) NOT NULL,
  `titulo` VARCHAR(120) NOT NULL,
  `retencao` INTEGER NOT NULL,
  `avisar_autor` BOOLEAN NOT NULL DEFAULT false,
  `configuracao` LONGTEXT NOT NULL,
  `ordem` INTEGER NOT NULL DEFAULT 0,
  `criado_em` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `idx_regra_notificacao_entidade` (`Entidade_id`, `ordem`),
  CONSTRAINT `fk_regra_notificacao_entidade` FOREIGN KEY (`Entidade_id`) REFERENCES `entidade` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notificacao` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `Entidade_id` BIGINT NOT NULL,
  `Fluxo_id` BIGINT NULL,
  `Registro_id` BIGINT NULL,
  `Usuario_id` BIGINT NOT NULL,
  `evento` VARCHAR(20) NOT NULL,
  `categoria` VARCHAR(20) NOT NULL,
  `avisar_autor` BOOLEAN NOT NULL DEFAULT false,
  `total` INTEGER NOT NULL DEFAULT 1,
  `detalhe` LONGTEXT NOT NULL,
  `criado_em` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `expira_em` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_notificacao_entidade` (`Entidade_id`, `expira_em`),
  INDEX `idx_notificacao_registro` (`Registro_id`),
  INDEX `idx_notificacao_fluxo` (`Fluxo_id`),
  INDEX `idx_notificacao_usuario` (`Usuario_id`),
  INDEX `idx_notificacao_expira` (`expira_em`),
  CONSTRAINT `fk_notificacao_entidade` FOREIGN KEY (`Entidade_id`) REFERENCES `entidade` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_notificacao_fluxo` FOREIGN KEY (`Fluxo_id`) REFERENCES `fluxo` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_notificacao_registro` FOREIGN KEY (`Registro_id`) REFERENCES `registro` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_notificacao_usuario` FOREIGN KEY (`Usuario_id`) REFERENCES `usuario` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `leitura_notificacao` (
  `Notificacao_id` BIGINT NOT NULL,
  `Usuario_id` BIGINT NOT NULL,
  `lida_em` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`Notificacao_id`, `Usuario_id`),
  INDEX `idx_leitura_notificacao_usuario` (`Usuario_id`),
  CONSTRAINT `fk_leitura_notificacao` FOREIGN KEY (`Notificacao_id`) REFERENCES `notificacao` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_leitura_notificacao_usuario` FOREIGN KEY (`Usuario_id`) REFERENCES `usuario` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Sempre no fim: só fica registrada se tudo acima deu certo.
INSERT IGNORE INTO `migracao` (`nome`) VALUES ('001-fluxos-notificacoes.sql');
