"""Reviewed Chinese labels for all 73 product categories. Empty is its own group."""

GROUPS = {
    "家居百货": "artes artes_e_artesanato artigos_de_festas artigos_de_natal cama_mesa_banho casa_conforto casa_conforto_2 casa_construcao construcao_ferramentas_construcao construcao_ferramentas_ferramentas construcao_ferramentas_iluminacao construcao_ferramentas_jardim construcao_ferramentas_seguranca cool_stuff ferramentas_jardim flores la_cuisine market_place moveis_colchao_e_estofado moveis_cozinha_area_de_servico_jantar_e_jardim moveis_decoracao moveis_escritorio moveis_quarto moveis_sala utilidades_domesticas",
    "美妆个护": "beleza_saude perfumaria",
    "数码家电": "audio cine_foto climatizacao consoles_games eletrodomesticos eletrodomesticos_2 eletronicos eletroportateis informatica_acessorios pc_gamer pcs portateis_casa_forno_e_cafe portateis_cozinha_e_preparadores_de_alimentos tablets_impressao_imagem telefonia telefonia_fixa",
    "运动文娱": "esporte_lazer instrumentos_musicais cds_dvds_musicais dvds_blu_ray musica",
    "服饰鞋包": "fashion_bolsas_e_acessorios fashion_calcados fashion_esporte fashion_roupa_feminina fashion_roupa_infanto_juvenil fashion_roupa_masculina fashion_underwear_e_moda_praia malas_acessorios relogios_presentes",
    "母婴玩具": "bebes brinquedos fraldas_higiene",
    "食品饮料": "alimentos alimentos_bebidas bebidas",
    "宠物用品": "pet_shop",
    "汽车用品": "automotivo",
    "图书文具": "livros_importados livros_interesse_geral livros_tecnicos papelaria",
    "工业商用": "agro_industria_e_comercio industria_comercio_e_negocios sinalizacao_e_seguranca",
    "其他服务": "seguros_e_servicos",
}
CATEGORY = {raw: chinese for chinese, raw_list in GROUPS.items() for raw in raw_list.split()}
CATEGORY[""] = "未分类"
